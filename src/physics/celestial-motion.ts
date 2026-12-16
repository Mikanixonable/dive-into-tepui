// 天体1体の運動。解析暦・数値暦のどちらでも太陽系重心中心の位置・速度・加速度を合成し、
// 自転姿勢・2次重力場・大気・公転回転基準系を時刻から算出・提供する。対象は自身1体分の値。
// 数値暦が惑星系の重心しか収録していない系では、惑星本体と衛星はそこから重心オフセットを介して
// 組む。恒星/惑星/衛星の違いはクラスで表し、衛星・惑星と系の重心の関係は PlanetSystem が持つ。
import type { Atmosphere } from './atmosphere';
import { qFromForwardUp } from '../math/quat';
import { DEG_TO_RAD } from '../math/angle';
import { type PointEphemeris, boundBaryStateAt } from './ephemeris/point';
import { cassiniSpinAxis, meridianBasisToEci, meridianDirection, orthogonalizedTo, spinPhaseOf } from './body-orientation';
import { ECI_POLE, ECL_POLE_ECI, raDecToEci } from './ecliptic';
import { JULIAN_CENTURY, type KeplerOrbit, keplerOrbitAccel, keplerOrbitMeanDirection, keplerOrbitNormal, keplerOrbitRotation, keplerOrbitState } from './kepler-orbit';
import { collinearClearanceRatio, hasStableTriangularPoints } from './lagrange';
import { type CelestialBodyDef, type PlanetDef, type SatelliteDef, type StarDef, spinRateOf } from './celestial-body-def';
import type {
  CelestialKind, Degree2Gravity, FrameRotation, BodyOrientation, CelestialBody,
  EphemerisBody, OrbitingCelestialBody,
} from './celestial-body';
import {
  type KinematicState, addPrimaryRelative, fromStarRelative, kinematicState, toPrimaryRelative,
} from './kinematic-state';
import { SECONDS_PER_DAY } from './time';
import { type TimeCacheStats, TimeRing, addTimeCacheStats } from '../math/time-ring';
import { type Vec3, add, addScaled, cross, len, lenSq, norm, scale, v3 } from '../math/vec3';
import type { EciTransform } from './eci-transform';
import type { PlanetSystem } from './planet-system';

// 天体1体の、ある時刻での ECI の値ひとそろい。位置・速度とその2階微分が近傍時刻への外挿を
// 支え、向きの量は姿勢を解決済みの形で持つ。
interface EciValues {
  readonly state: KinematicState;
  readonly accel: Vec3; // ECI 加速度 [m/s²]
  readonly degree2: Degree2Gravity | null;
  readonly atmosphere: Atmosphere | null;
}

// state.t と accel から時刻 t における位置を2次近似で弾道外挿する。
// 1ステップの時間幅内では3次以上の加速度変化項が無視できるため十分な精度を得られる。
function extrapolatedPosition(eci: EciValues, t: number): Vec3 {
  const { r, v } = eci.state;
  const s = t - eci.state.t;
  if (s === 0) return r;
  return v3(
    r.x + v.x * s + 0.5 * eci.accel.x * s * s,
    r.y + v.y * s + 0.5 * eci.accel.y * s * s,
    r.z + v.z * s + 0.5 * eci.accel.z * s * s,
  );
}

// 同じ外挿で、時刻 t での位置と速度を揃える。
function extrapolatedState(eci: EciValues, t: number): KinematicState {
  const s = t - eci.state.t;
  if (s === 0) return eci.state;
  return kinematicState<'eci'>(t, extrapolatedPosition(eci, t), addScaled(eci.state.v, eci.accel, s));
}

export abstract class CelestialMotion implements CelestialBody, EphemerisBody {
  public abstract readonly def: CelestialBodyDef;
  public abstract readonly kind: CelestialKind;

  // 主天体。惑星なら恒星、衛星ならその惑星、恒星自身は null。
  public abstract get primary(): CelestialMotion | null;

  // この天体1体ぶんの数値暦。暦に収録されていない天体では null。
  private bodyEphemeris: PointEphemeris | null = null;

  // ECI 化の変換器。どの天体を原点に置くかは系レベルの選択なので、系から結んでもらう。
  private eciTransform: EciTransform | null = null;

  private readonly eciCache = new TimeRing<EciValues>();

  // 自身の暦を関連付ける。関連付けるまでの間や null を設定した後は、解析暦が位置を算出する。
  public bindEphemeris(ephemeris: PointEphemeris | null): void {
    this.bodyEphemeris = ephemeris;
  }

  // ECI 化の変換器を結ぶ。結ぶまでは ECI の値を算出できない。
  public bindEciTransform(transform: EciTransform): void {
    this.eciTransform = transform;
  }

  // pivot で厳密に引いた値から時刻 t へ2次外挿した ECI 位置・速度。t を省くと pivot 自身の
  // 厳密な値。|t − pivot| は積分1歩の幅程度に収めること。
  public stateAt(pivot: number, t: number = pivot): KinematicState {
    return extrapolatedState(this.eciAt(pivot), t);
  }

  // 同等の外挿で位置のみを算出する。毎ステップ全エンティティ分走る経路なので、位置だけで足りる
  // ところではこちらを使う(stateAt より割り当てが 1 つ少ない)。
  public positionAt(pivot: number, t: number = pivot): Vec3 {
    return extrapolatedPosition(this.eciAt(pivot), t);
  }

  // 時刻 pivot の姿勢込みの2次重力場。2次重力場を持たない天体は null。
  public degree2At(pivot: number): Degree2Gravity | null {
    return this.eciAt(pivot).degree2;
  }

  // 時刻 pivot の自転軸込みの大気。大気を持たない天体は null。
  public atmosphereAt(pivot: number): Atmosphere | null {
    return this.eciAt(pivot).atmosphere;
  }

  // 宣言された天体 id。
  public get id(): string {
    return this.def.id;
  }

  // 解析暦が算出する太陽系重心中心の位置・速度。
  public abstract analyticStateAt(t: number): KinematicState<'analytic'>;

  // 解析暦が算出する主星中心の位置・速度。**解析経路の ECI 化はこちらどうしの差で組む。**
  public abstract analyticStarRelStateAt(t: number): KinematicState<'starRel'>;

  // 解析暦が算出する加速度。用途は基準時刻 pivot から各積分ステージの時刻へ位置を外挿する2次項
  // であるため、**位置モデルの二階微分に揃える** — 二体部分は軌道の n²a³ から取り、惑星本体には衛星から受ける
  // 加速度を入れる。二階微分に載らない衛星の周期補正項ぶんの残差は、外挿幅の2乗で効く
  // (月で 1 歩 20 s のとき数 mm)。
  public abstract analyticAccelAt(t: number): Vec3;

  // 自転軸(単位ベクトル、ECI)と、その軸まわりの自転位相 [rad]。自転モデルを持たない天体は null。
  // 位相は body-orientation.ts の基準方向(天体赤道と ECI 赤道の昇交点)から測る。
  public abstract orientationAt(t: number): BodyOrientation | null;

  // 2次重力場を時刻 t の姿勢込みで解決する。2次重力場を持たない天体は null。
  protected abstract computeDegree2At(t: number): Degree2Gravity | null;

  // 大気を時刻 t の自転軸込みで解決する。大気を持たない天体は null。
  protected abstract computeAtmosphereAt(t: number): Atmosphere | null;

  // 自転に固定した回転基準系(ẑ = 自転軸、x̂ = 本初子午線方向)。自転モデルを持たない天体では null。
  // 逆行自転する天体でも ẑ は IAU の「北極」のままで、逆行は omega の符号に現れる
  // (DEVELOP/SPEC/CELESTIAL.md 8節)— x̂ が IAU の極を基準に定義されているため。
  public spinRotationAt(t: number): FrameRotation | null {
    const orientation = this.orientationAt(t);
    const rate = this.spinRate;
    if (orientation === null || rate === null) return null;
    return { q: meridianBasisToEci(orientation.axis, orientation.spinAngle), omega: scale(orientation.axis, rate) };
  }

  // 自転角速度 [rad/s]。自転モデルを持たない天体は null。
  public get spinRate(): number | null {
    return spinRateOf(this.def);
  }

  // 保持する時刻キャッシュを合算した照合の累計。
  public get cacheStats(): TimeCacheStats {
    return this.eciCache.stats;
  }

  // 時刻 pivot の ECI の値ひとそろい。姿勢の解決もここへ畳むので、同じ pivot なら
  // 2次重力場も大気も1度しか組み直さない。
  private eciAt(pivot: number): EciValues {
    const cached = this.eciCache.get(pivot);
    if (cached !== null) return cached;
    const eci = this.eci;
    return this.eciCache.put(pivot, {
      state: eci.stateAt(pivot, this),
      accel: eci.accelAt(pivot, this),
      degree2: this.computeDegree2At(pivot),
      atmosphere: this.computeAtmosphereAt(pivot),
    });
  }

  // bindEciTransform より前に読むと例外。
  private get eci(): EciTransform {
    const transform = this.eciTransform;
    if (transform === null) throw new Error(`CelestialMotion: ${this.id} の ECI 変換器が結ばれていない`);
    return transform;
  }

  // 自分自身が暦に収録されている範囲での重心中心位置・速度。収録外・有効期間外では null。
  public ownNumericStateAt(t: number): KinematicState<'numeric'> | null {
    return boundBaryStateAt(this.bodyEphemeris, t);
  }

  // 数値暦が算出するこの天体の重心中心位置・速度。取得できなければ null。
  public numericStateAt(t: number): KinematicState<'numeric'> | null {
    return this.ownNumericStateAt(t);
  }

}

export class StarMotion extends CelestialMotion {
  public readonly kind: CelestialKind = 'star';

  // この恒星を主星とする惑星-衛星系(登録順)。重心の位置を決めるのに要る。
  private readonly systems: PlanetSystem[] = [];

  private readonly analyticCache = new TimeRing<KinematicState<'analytic'>>();

  // 惑星-衛星系は addPlanetSystem で後から登録する。
  public constructor(public readonly def: StarDef) {
    super();
  }

  // 恒星は階層の根。
  public get primary(): CelestialMotion | null { return null; }

  // 惑星-衛星系をこの恒星へ登録する。**組むときは planet-system.ts の planetSystem() を使う** —
  // 登録し忘れずに作れる唯一の入口。
  public addPlanetSystem(system: PlanetSystem): void {
    this.systems.push(system);
  }

  // 恒星の太陽系重心状態。同じ時刻に多数から引かれるので1度へ畳む。
  public analyticStateAt(t: number): KinematicState<'analytic'> {
    const cached = this.analyticCache.get(t);
    if (cached !== null) return cached;
    return this.analyticCache.put(t, this.computeAnalyticStateAt(t));
  }

  // 恒星は主星相対系の原点なので、その系での加速度は厳密に 0。
  public analyticAccelAt(): Vec3 {
    return v3();
  }

  // 主星は自分中心の座標系の原点。
  public analyticStarRelStateAt(t: number): KinematicState<'starRel'> {
    return kinematicState<'starRel'>(t, v3(), v3());
  }

  // 重心相対位置のキャッシュは恒星1体につき1つなので、ここで一緒に数える。
  public get cacheStats(): TimeCacheStats {
    return addTimeCacheStats(super.cacheStats, this.analyticCache.stats);
  }

  // 恒星の太陽系重心相対位置 −Σ(μ_i/μ_total)·r_i。r_i は各系の重心の**主星相対**位置のため
  // 循環参照を起こさない。惑星本体と衛星の内訳は各系の重心計算に内包される。
  private computeAnalyticStateAt(t: number): KinematicState<'analytic'> {
    // μ = 0 は「重力を無視すると宣言した」の意。その恒星は重心を動かさないので原点に置く。
    if (this.def.mu <= 0) return kinematicState<'analytic'>(t, v3(), v3());

    let muTotal = this.def.mu;
    for (const system of this.systems) muTotal += system.mu;

    let r = v3();
    let v = v3();
    for (const system of this.systems) {
      // 重力を無視すると宣言した系は重心を動かさないので、二体解を解く前にスキップする。
      const w = system.mu / muTotal;
      if (w === 0) continue;
      const rel = system.starRelStateAt(t);
      r = addScaled(r, rel.r, -w);
      v = addScaled(v, rel.v, -w);
    }
    return kinematicState<'analytic'>(t, r, v);
  }

  // 恒星は自転姿勢を持たない。
  public orientationAt(): BodyOrientation | null {
    return null;
  }

  // 恒星は質点として扱う。
  protected computeDegree2At(): Degree2Gravity | null {
    return null;
  }

  // 恒星は大気を持たない。
  protected computeAtmosphereAt(): Atmosphere | null {
    return null;
  }
}

export abstract class OrbitingMotion extends CelestialMotion implements OrbitingCelestialBody {
  public abstract readonly def: PlanetDef | SatelliteDef;

  // 主天体。惑星なら恒星、衛星ならその惑星。公転している以上、必ず持つ。
  public abstract get primary(): CelestialMotion;

  // 二体部分の軌道。衛星は周期摂動項を含まない平均要素。
  public abstract get keplerOrbit(): KeplerOrbit;

  // 自分に固定した回転基準系(x̂ = 主天体→自分、ẑ = 軌道面法線: SPEC/CELESTIAL.md 8節)。
  // **基底は常に実状態から組む** — 供給源が数値暦でも解析暦でも同じ定義なので、数値暦の
  // 有効期間の端をまたいでも定義は変わらない。角運動量が縮退している時だけ、平面が決まらない
  // ので二体要素へ落ちる。
  public orbitFrameRotationAt(t: number): FrameRotation {
    const rel = this.orbitRelStateAt(t);
    const h = cross(rel.r, rel.v);
    const xHat = norm(rel.r);
    const zHat = norm(h);
    const yHat = cross(zHat, xHat);
    const q = qFromForwardUp(zHat, yHat);
    if (q === null) return keplerOrbitRotation(this.keplerOrbit, t);
    return { q, omega: scale(zHat, len(h) / (len(rel.r) * len(rel.r))) };
  }

  // 軌道面の法線(単位ベクトル、ECI)。基底と同じく実状態から組む。
  public orbitNormalAt(t: number): Vec3 {
    const rel = this.orbitRelStateAt(t);
    const h = cross(rel.r, rel.v);
    return lenSq(h) > 0 ? norm(h) : keplerOrbitNormal(this.keplerOrbit, t);
  }

  // 共線点(L1/L2/L3)が行き先として意味を持つか。副天体が軽いほどヒル半径が縮んで L1 が
  // 表面へ寄るので、副天体半径に対する余裕が minClearanceRatio 倍に満たない系は共線点を
  // 持たないものとして扱う(判定裕度 minClearanceRatio は引数で指定する)。
  public hasUsableCollinearPoints(minClearanceRatio: number): boolean {
    const mu = this.massRatio;
    if (mu === null || mu <= 0) return false;
    return collinearClearanceRatio(mu, this.keplerOrbit.a, this.def.radius) >= minClearanceRatio;
  }

  // 三角点(L4/L5)が線形安定か(Routh の質量比条件)。
  public hasStableTriangularPoints(): boolean {
    const mu = this.massRatio;
    return mu !== null && mu > 0 && hasStableTriangularPoints(mu);
  }

  // 時刻 t の自転軸と自転位相を、PoleModel の分類ごとに解く。
  public orientationAt(t: number): BodyOrientation | null {
    const model = this.def.pole;
    if (model === undefined) return null;
    // 'eciPole' は ECI の極軸そのもの。軸が ECI に固定されているため、ここを時刻に依らない
    // 位相にすると spinRotationAt() の omega だけが進み、フレーム姿勢 q が時間変化しなくなる。
    if (model.kind === 'eciPole') {
      return { axis: ECI_POLE, spinAngle: model.w0Deg * DEG_TO_RAD + model.spinRate * t };
    }
    if (model.kind === 'iau') {
      const cy = t / JULIAN_CENTURY;
      const axis = raDecToEci(
        model.ra0Deg + model.ra1DegPerCentury * cy,
        model.dec0Deg + model.dec1DegPerCentury * cy,
      );
      const w = (model.w0Deg + model.wRateDegPerDay * (t / SECONDS_PER_DAY)) * DEG_TO_RAD;
      return { axis, spinAngle: w };
    }
    // 同期回転する衛星は、軌道面法線から傾いた自転軸のまわりで本初子午線が親を向き続ける。
    // 一様自転する本初子午線は真黄経ではなく平均黄経を追うため、向きは真近点角では表せない。
    const orbit = this.keplerOrbit;
    const axis = cassiniSpinAxis(ECL_POLE_ECI, keplerOrbitNormal(orbit, t), model.obliquity);
    const toPrimary = scale(keplerOrbitMeanDirection(orbit, t), -1);
    return { axis, spinAngle: spinPhaseOf(axis, toPrimary) };
  }

  // 主軸座標系の長軸は本初子午線と同じ向き(C22 項は2回対称なので符号は効かない)。
  protected computeDegree2At(t: number): Degree2Gravity | null {
    const model = this.def.degree2;
    if (model === undefined) return null;
    const orientation = this.orientationAt(t);
    if (orientation === null) return null;
    const tesseral = model.c22 === 0 ? null : {
      c22: model.c22,
      longAxis: orthogonalizedTo(orientation.axis, meridianDirection(orientation.axis, orientation.spinAngle)),
    };
    return { j2: model.j2, refRadius: model.refRadius, pole: orientation.axis, tesseral };
  }

  // 大気は自転軸を共回転の軸として要求するので、姿勢を持たない天体は大気を持てない。
  protected computeAtmosphereAt(t: number): Atmosphere | null {
    const model = this.def.atmosphere;
    if (model === undefined) return null;
    const orientation = this.orientationAt(t);
    if (orientation === null) return null;
    return { ...model, pole: orientation.axis };
  }

  // 主天体に対する質量比 mu = m2/(m1+m2)。どちらかが重力を無視すると宣言されている
  // (mu = 0)なら null — 0 を比として通すと共線点を解く反復が発散し、1 を通すと L1 が
  // 主天体の中心に落ちる。
  private get massRatio(): number | null {
    const primaryMu = this.primary.def.mu;
    if (primaryMu <= 0 || this.def.mu <= 0) return null;
    return this.def.mu / (primaryMu + this.def.mu);
  }

  // 自分の軌道要素が乗っている点を暦が直接収録している範囲での状態。既定は自分自身で、
  // 惑星は系の重心位置・速度を返す(惑星の軌道要素は本体ではなく系の重心の軌道であるため)。
  protected orbitPointNumericStateAt(t: number): KinematicState<'numeric'> | null {
    return this.ownNumericStateAt(t);
  }

  // 自分の軌道が乗っている点の、主天体に対する実位置・実速度。**周期項を含む。**
  // 数値暦が自分の軌道点と主天体の両方を直接収録している期間は数値暦由来、それ以外は
  // 解析暦由来。どちらも同じ「実状態」なので、境界で定義は変わらない。
  private orbitRelStateAt(t: number): KinematicState<'primaryRel'> {
    return this.numericOrbitRelStateAt(t) ?? this.analyticOrbitRelStateAt(t);
  }

  // 解析暦での、自分の軌道が乗っている点の主天体相対状態。惑星は系の重心、衛星は自分自身。
  protected abstract analyticOrbitRelStateAt(t: number): KinematicState<'primaryRel'>;

  // 数値暦が自分の軌道の中心天体と、その軌道が乗っている点の両方を直接収録している
  // 有効期間での相対位置・速度。引けなければ null。
  private numericOrbitRelStateAt(t: number): KinematicState<'primaryRel'> | null {
    // 合成した numericStateAt は使わない — 未収録の衛星では「収録済みの親 + 解析の相対」から
    // 主天体を引いた差が解析の相対そのものになり、数値暦由来として識別される値が解析由来になる。
    const own = this.orbitPointNumericStateAt(t);
    const primaryState = this.primary.ownNumericStateAt(t);
    if (own === null || primaryState === null) return null;
    return toPrimaryRelative(t, own, primaryState);
  }
}

export class PlanetMotion extends OrbitingMotion {
  public readonly kind: CelestialKind = 'planet';

  // star は主星。system は自分が属する惑星-衛星系で、軌道と衛星の一覧はそちらが持つ。
  // **組むときは planet-system.ts の planetSystem() を使う** — 系と本体を結び忘れずに作れる唯一の入口。
  public constructor(
    public readonly def: PlanetDef, public readonly star: StarMotion, public readonly system: PlanetSystem,
  ) {
    super();
  }

  public get primary(): CelestialMotion { return this.star; }
  public get keplerOrbit(): KeplerOrbit { return this.system.orbit; }

  // 惑星の軌道要素が乗っているのは本体ではなく系の重心。
  protected override orbitPointNumericStateAt(t: number): KinematicState<'numeric'> | null {
    return this.system.ownNumericStateAt(t) ?? this.ownNumericStateAt(t);
  }

  // 系の重心の主星相対状態。解析暦での惑星の運動は純粋な二体解なので、これが実状態そのもの。
  protected override analyticOrbitRelStateAt(t: number): KinematicState<'primaryRel'> {
    return keplerOrbitState(this.system.orbit, t);
  }

  // 本体を収録していない系は、収録された系の重心から重心オフセットぶんを差し引いて補う。
  public override numericStateAt(t: number): KinematicState<'numeric'> | null {
    const own = this.ownNumericStateAt(t);
    if (own !== null) return own;
    const bary = this.system.ownNumericStateAt(t);
    if (bary === null) return null;
    return addPrimaryRelative(
      bary, toPrimaryRelative(t, this.analyticStarRelStateAt(t), this.system.starRelStateAt(t)));
  }

  // 惑星本体の太陽系重心状態。
  public analyticStateAt(t: number): KinematicState<'analytic'> {
    return fromStarRelative(this.star.analyticStateAt(t), this.analyticStarRelStateAt(t));
  }

  // 惑星本体の主星相対状態。系の重心から衛星ぶんの重心補正を差し引いた位置で、
  // 補正が全衛星に依存するので系がまとめて畳んでいる。
  public analyticStarRelStateAt(t: number): KinematicState<'starRel'> {
    return this.system.bodyStarRelStateAt(t);
  }

  // 系の重心の主星まわりの二体加速度に、衛星が本体を引く加速度を足したもの。位置モデル
  // 「系の重心 − Σ w_i·ρ_i」の 2 階微分そのもので、加速度を引くのは本体の位置ではなく重心。
  public analyticAccelAt(t: number): Vec3 {
    return add(
      keplerOrbitAccel(this.system.orbit, t, this.system.starRelStateAt(t).r),
      this.system.bodyAccelFromSatellitesAt(t),
    );
  }

  // 系のキャッシュは惑星本体と1対1なので、ここで一緒に数える。
  public get cacheStats(): TimeCacheStats {
    return addTimeCacheStats(super.cacheStats, this.system.cacheStats);
  }
}

export class SatelliteMotion extends OrbitingMotion {
  public readonly kind: CelestialKind = 'satellite';

  // 系の中での自分の登録順。系が畳んだ一式から自分のぶんを引くのに要る。
  private readonly index: number;

  // system は自分が属する惑星-衛星系。自分をその重心補正の対象として登録するので、惑星本体の
  // 絶対位置を初めて引く前に全衛星を作り終えていなければならない。
  public constructor(public readonly def: SatelliteDef, public readonly system: PlanetSystem) {
    super();
    this.index = system.addSatellite(this);
  }

  // 主天体である惑星本体。
  public get planet(): PlanetMotion { return this.system.body; }

  public get primary(): CelestialMotion { return this.planet; }
  public get keplerOrbit(): KeplerOrbit { return this.def.orbit.kepler; }

  // 衛星の太陽系重心状態。
  public analyticStateAt(t: number): KinematicState<'analytic'> {
    return fromStarRelative(this.planet.star.analyticStateAt(t), this.analyticStarRelStateAt(t));
  }

  // 衛星の主星相対状態。惑星本体へ惑星相対モデルを足した位置で、系がまとめて畳んでいる。
  public analyticStarRelStateAt(t: number): KinematicState<'starRel'> {
    return this.system.satelliteStarRelStateAt(this.index, t);
  }

  // 惑星本体相対の実状態。周期摂動項を含む(平均要素の二体解ではない)。
  protected override analyticOrbitRelStateAt(t: number): KinematicState<'primaryRel'> {
    return this.system.satelliteRelStateAt(this.index, t);
  }

  // 惑星本体の加速度に惑星まわりの二体加速度を足す。
  public analyticAccelAt(t: number): Vec3 {
    return add(
      this.planet.analyticAccelAt(t),
      keplerOrbitAccel(this.def.orbit.kepler, t, this.system.satelliteRelStateAt(this.index, t).r),
    );
  }

  // 未収録の衛星は、数値暦から得られる惑星本体の位置へ惑星相対モデルを加算して補う。
  public override numericStateAt(t: number): KinematicState<'numeric'> | null {
    const own = this.ownNumericStateAt(t);
    if (own !== null) return own;
    const planet = this.planet.numericStateAt(t);
    return planet === null ? null
      : addPrimaryRelative(planet, this.system.satelliteRelStateAt(this.index, t));
  }
}
