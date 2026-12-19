// 与えられた加速度による RK4 積分の器(ケプラーの二体問題の解析式込み)、天体の2次重力場に
// よる摂動、および一質点にかかる全加速度(重力 + 2次重力場 + 大気抵抗 + 推力)の合成の
// 唯一の定義箇所。THREE/DOM 非依存の純関数。
import { attractorAccel } from './attractor';
import { type KinematicState, kinematicState } from './kinematic-state';
import { dragAccel } from './atmosphere';
import type { ShadowCasters } from './shadow';
import { srpAccel } from './srp';
import { isStar } from './celestial-body-def';
import { type Vec3, add, cross, dot, lenSq, sub, v3 } from '../math/vec3';
import type { CelestialBody, Degree2Gravity } from './celestial-body';

export interface DynamicsEnvironmentSample {
  readonly t: number;
  readonly r: Vec3;
  readonly v: Vec3;
  readonly sunDist: number;
  readonly sunlit: number;
  readonly sunDir: Vec3;
  readonly atmosphere: ReturnType<CelestialBody['atmosphereAt']>;
  readonly atmosphereState: KinematicState | null;
}

// 状態(位置・速度)から加速度を返すコールバック。RK4 の各中間ステージ(k1〜k4)ごとに、
// その評価時刻における絶対時刻 t とともに呼ばれる。RK4 が4次精度を持つのは非自励系
// y' = f(t, y) の各中間値をそれぞれ対応する時刻で評価したときに限られ、t を1点(例えばステップ
// 中点)へ固定して自励系として扱うと、求積が中点則相当へ落ちて大域誤差が O(h²) へ
// 退化する — 重力源が動く系(天体がステップの間に位置を変える)では t を無視できない。
type AccelFn = (t: number, rx: number, ry: number, rz: number, vx: number, vy: number, vz: number) => Vec3;

// 天体の2次重力場による摂動加速度。rRel はその天体の中心からの相対位置。
// J2(極方向の扁平)は軌道面に非対称なトルクを与えて昇交点を歳差させ、C22(赤道断面の
// 楕円性)は主軸座標系の長軸まわりに2回対称な経度依存を加える。
export function degree2Accel(rRel: Vec3, mu: number, g: Degree2Gravity): Vec3 {
  const r2 = lenSq(rRel);
  if (r2 < 1) return v3();
  const rl = Math.sqrt(r2);
  const inv5 = 1 / (r2 * r2 * rl);
  const muR2 = mu * g.refRadius * g.refRadius;

  // J2: a = k[(1 − 5u²)r + 2(r·p̂)p̂], u = (r·p̂)/|r|
  const z = dot(rRel, g.pole);
  const k = -1.5 * g.j2 * muR2 * inv5;
  const f = 1 - (5 * z * z) / r2;
  let ax = k * (rRel.x * f + 2 * z * g.pole.x);
  let ay = k * (rRel.y * f + 2 * z * g.pole.y);
  let az = k * (rRel.z * f + 2 * z * g.pole.z);

  // C22: ポテンシャル 3·C22·μ·R²·(x² − y²)/|r|⁵ の勾配。x̂ は長軸、ŷ = p̂ × x̂。
  if (g.tesseral !== null) {
    const xHat = g.tesseral.longAxis;
    const yHat = cross(g.pole, xHat);
    const x = dot(rRel, xHat);
    const y = dot(rRel, yHat);
    const a2 = 3 * g.tesseral.c22 * muR2 * inv5;
    const radial = (-5 * (x * x - y * y)) / r2;
    ax += a2 * (2 * x * xHat.x - 2 * y * yHat.x + radial * rRel.x);
    ay += a2 * (2 * x * xHat.y - 2 * y * yHat.y + radial * rRel.y);
    az += a2 * (2 * x * xHat.z - 2 * y * yHat.z + radial * rRel.z);
  }

  return v3(ax, ay, az);
}

// RK4 の4段で評価した標本を平均するときの段ごとの重み(k1〜k4 の順)。
const RK4_STAGE_WEIGHTS: readonly number[] = [1, 2, 2, 1];

// 標本列 samples の i 番目に掛ける重み。4個なら RK4 の段の重み、それ以外は等重み 1。
export function rk4SampleWeight(sampleCount: number, index: number): number {
  return sampleCount === 4 ? RK4_STAGE_WEIGHTS[index]! : 1;
}

// 加速度コールバック accel だけを使って RK4 で 1 ステップ積分する。
// 入力 s は書き換えず、時刻も dt だけ進めた新しい KinematicState を返す。
export function stepRK4(s: KinematicState, dt: number, accel: AccelFn): KinematicState {
  const r0x = s.r.x, r0y = s.r.y, r0z = s.r.z;
  const v0x = s.v.x, v0y = s.v.y, v0z = s.v.z;
  const h2 = dt / 2;
  const h6 = dt / 6;

  const tMid = s.t + h2;

  // k1
  const kr1x = v0x, kr1y = v0y, kr1z = v0z;
  const a1 = accel(s.t, r0x, r0y, r0z, v0x, v0y, v0z);
  const kv1x = a1.x, kv1y = a1.y, kv1z = a1.z;

  // k2
  const r2x = r0x + kr1x * h2, r2y = r0y + kr1y * h2, r2z = r0z + kr1z * h2;
  const v2x = v0x + kv1x * h2, v2y = v0y + kv1y * h2, v2z = v0z + kv1z * h2;
  const kr2x = v2x, kr2y = v2y, kr2z = v2z;
  const a2 = accel(tMid, r2x, r2y, r2z, v2x, v2y, v2z);
  const kv2x = a2.x, kv2y = a2.y, kv2z = a2.z;

  // k3
  const r3x = r0x + kr2x * h2, r3y = r0y + kr2y * h2, r3z = r0z + kr2z * h2;
  const v3x = v0x + kv2x * h2, v3y = v0y + kv2y * h2, v3z = v0z + kv2z * h2;
  const kr3x = v3x, kr3y = v3y, kr3z = v3z;
  const a3 = accel(tMid, r3x, r3y, r3z, v3x, v3y, v3z);
  const kv3x = a3.x, kv3y = a3.y, kv3z = a3.z;

  // k4
  const r4x = r0x + kr3x * dt, r4y = r0y + kr3y * dt, r4z = r0z + kr3z * dt;
  const v4x = v0x + kv3x * dt, v4y = v0y + kv3y * dt, v4z = v0z + kv3z * dt;
  const kr4x = v4x, kr4y = v4y, kr4z = v4z;
  const a4 = accel(s.t + dt, r4x, r4y, r4z, v4x, v4y, v4z);
  const kv4x = a4.x, kv4y = a4.y, kv4z = a4.z;

  return kinematicState<'eci'>(
    s.t + dt,
    v3(
      r0x + h6 * (kr1x + kr4x + 2 * (kr2x + kr3x)),
      r0y + h6 * (kr1y + kr4y + 2 * (kr2y + kr3y)),
      r0z + h6 * (kr1z + kr4z + 2 * (kr2z + kr3z))
    ),
    v3(
      v0x + h6 * (kv1x + kv4x + 2 * (kv2x + kv3x)),
      v0y + h6 * (kv1y + kv4y + 2 * (kv2y + kv3y)),
      v0z + h6 * (kv1z + kv4z + 2 * (kv2z + kv3z))
    )
  );
}

// 全天体からの重力(Σ attractorAccel — ECI が非慣性系であることの補正込み)と、2次重力場を
// 持つ天体ぶんのその摂動、大気抵抗、太陽輻射圧。t は加速度を評価すべき絶対時刻(RK4 の各ステージ
// の評価時刻)で、重力項(質点・2次重力場とも)は天体位置を pivot からその時刻へ外挿してから
// 評価する — 距離の3乗に比例する重力計算では、ステップ幅ぶんの天体移動が精度を左右するため。
// 日照率・輻射圧・大気も重力と同じく各評価ステージの時刻で評価する。これらを pivot に据え置くと、
// ステップが長い時間加速時に SRP/食と大気相対速度が同じ時刻を見なくなる。
// occluders は、この区間に影を落としうる天体の候補。
export function environmentSampleAt(
  t: number, r: Vec3, v: Vec3, star: CelestialBody | null,
  occluders: ShadowCasters, atmosphereBody: CelestialBody | null, pivot: number,
): DynamicsEnvironmentSample {
  const toSun = star === null ? v3() : sub(star.positionAt(pivot, t), r);
  const sunDist = Math.hypot(toSun.x, toSun.y, toSun.z);
  const sunDir = sunDist > 0 ? v3(toSun.x / sunDist, toSun.y / sunDist, toSun.z / sunDist) : v3();
  const sunlit = star === null ? 0 : occluders.sunlitAt(r, t);
  const atmosphere = atmosphereBody === null ? null : atmosphereBody.atmosphereAt(t);
  const atmosphereState = atmosphereBody === null || atmosphere === null
    ? null : atmosphereBody.stateAt(pivot, t);
  return { t, r, v, sunDist, sunlit, sunDir, atmosphere, atmosphereState };
}

// 時刻 t・位置 r・速度 v における質点への合成加速度を算出する。引数 environment には、
// 同一の (t, r, v) に対して評価された日照および大気情報を渡す。
function totalAccel(
  t: number,
  r: Vec3,
  v: Vec3,
  attractors: readonly CelestialBody[],
  atmosphereBody: CelestialBody | null,
  pivot: number,
  bcInv: number,
  srpCoeff: number,
  dt: number,
  environment: DynamicsEnvironmentSample,
): Vec3 {
  let ax = 0, ay = 0, az = 0;
  for (const attractor of attractors) {
    const g = attractorAccel(r, attractor, pivot, t);
    ax += g.x; ay += g.y; az += g.z;
    // 2次重力場は天体中心からの相対位置で評価する(質点重力と違い ECI 原点基準では組めない)。
    const degree2 = attractor.degree2At(pivot);
    if (degree2 !== null) {
      const b = attractor.positionAt(pivot, t);
      const d2 = degree2Accel(v3(r.x - b.x, r.y - b.y, r.z - b.z), attractor.def.mu, degree2);
      ax += d2.x; ay += d2.y; az += d2.z;
    }
    // 恒星ぶんの輻射圧をすべて加算する(恒星0個なら寄与0)。
    if (isStar(attractor) && srpCoeff !== 0) {
      const srp = srpAccel(r, attractor, pivot, srpCoeff, environment.sunlit, t);
      ax += srp.x; ay += srp.y; az += srp.z;
    }
  }
  const atmosphere = environment.atmosphere;
  if (atmosphereBody === null || atmosphere === null) return v3(ax, ay, az);
  // 抗力はその天体の中心を基準に測る。天体位置は重力項と同じくこのステージの評価時刻へ外挿する。
  const atmosphereState = environment.atmosphereState!;
  const b = atmosphereBody.positionAt(pivot, t);
  const drag = dragAccel(
    v3(r.x - b.x, r.y - b.y, r.z - b.z), sub(v, atmosphereState.v), bcInv, atmosphere, dt,
  );
  return v3(ax + drag.x, ay + drag.y, az + drag.z);
}

// 全天体重力 + 2次重力場 + 大気抵抗 + 太陽輻射圧 + 推力の RK4 1ステップ。
export function stepDynamics(
  state: KinematicState,
  dt: number,
  attractors: readonly CelestialBody[],
  occluders: ShadowCasters,
  atmosphereBody: CelestialBody | null,
  pivot: number,
  bcInv: number,
  srpCoeff: number,
  thrust: Vec3 | null,
): KinematicState {
  return stepDynamicsWithSamples(
    state, dt, attractors, occluders, atmosphereBody, pivot, bcInv, srpCoeff, thrust).state;
}

// RK4 の 1 ステップを実行し、各中間ステージで評価された環境サンプルの配列と新しい状態を返す。
// 引数 attractors はこのステップで考慮する重力源の一覧、occluders は日照率計算に用いる遮蔽体の候補
// (重力の絞り込みとは独立に指定可能)。atmosphereBody は抗力を及ぼす対象の大気天体
// (null なら抗力は恒等的にゼロ)。pivot は天体位置を厳密に取得した基準時刻。
export function stepDynamicsWithSamples(
  state: KinematicState,
  dt: number,
  attractors: readonly CelestialBody[],
  occluders: ShadowCasters,
  atmosphereBody: CelestialBody | null,
  pivot: number,
  bcInv: number,
  srpCoeff: number,
  thrust: Vec3 | null,
): { readonly state: KinematicState; readonly samples: readonly DynamicsEnvironmentSample[] } {
  // 日照・輻射圧が見る恒星は重力源一覧から取得する。恒星を含まない一覧では日照率が恒等的に 0。
  const star = attractors.find(isStar) ?? null;
  const samples: DynamicsEnvironmentSample[] = [];
  const next = stepRK4(state, dt, (t, rx, ry, rz, vx, vy, vz) => {
    const r = v3(rx, ry, rz);
    const v = v3(vx, vy, vz);
    const environment = environmentSampleAt(t, r, v, star, occluders, atmosphereBody, pivot);
    samples.push(environment);
    const a = totalAccel(
      t, r, v, attractors, atmosphereBody, pivot, bcInv, srpCoeff, dt, environment);
    return thrust ? add(a, thrust) : a;
  });
  return { state: next, samples };
}
