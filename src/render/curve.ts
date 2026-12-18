// Three.js による曲線の折れ線近似描画。解析曲線は setAnalyticCurve、離散点列は
// setHermiteCurve で設定する。サンプリング精度はカメラの視点距離に応じて決定される。

import * as THREE from 'three/webgpu';
import { MaxHeap } from '../math/max-heap';
import { acosClamped } from '../math/angle';
import { clamp01 } from '../math/scalar';
import { lenSq3 } from '../math/vec3';
import { CameraScale } from './camera/camera-scale';
import type { LineStyle } from './lines/line-style';
import { markOverlay } from './pipeline/lit-layer';

// t∈[0,1] における曲線上の点を out へ書く。sample(0) と sample(1) が一致するなら、その曲線は
// 閉じた輪として描かれる。
export type CurveSampler = (t: number, out: THREE.Vector3) => void;

// t∈[0,1] における頂点色を out へ書く。頂点が確定したあとに、その t で1回だけ呼ばれる。
// 書いた色はマテリアル色に乗算される。
export type CurveColorSampler = (t: number, out: THREE.Color) => void;

// 適応分割が目標にする、弦に対する曲線の膨らみ(サジッタ)の上限 [px]。1px を下回っていれば、
// 隣り合う画素の間に収まる。
const MAX_SAGITTA_PX = 0.5;

// 1辺あたりに許す折れ角の上限 [rad]。サジッタと並ぶもう一つの分割基準で、こちらは画面上の
// 大きさに依らず効くため、遠ズームでの粗さを決める。
const MAX_EDGE_TURN = (5 * Math.PI) / 180;

// 初期分割数の下限。閉曲線を1区間のままにすると、t=0/1 が同一点で弦が縮退する。
const INITIAL_SEGMENTS = 8;

// 頂点予算のうち初期頂点へ回してよい割合。残りを適応分割が逸脱の大きい区間へ配分するので、
// 少し余らせたほうが細部の要る場所に頂点が集まる。
const MAX_INITIAL_VERTEX_RATIO = 0.5;

// 頂点数の既定の上限 [頂点]。1周ぶんの閉曲線はサジッタ目標を満たして 360 頂点ほどで自ら
// 収束するので、それに余裕を足した値を採る。
const DEFAULT_MAX_VERTICES = 512;

const uniformTsCache = new Map<number, readonly number[]>();

// t を segments 等分した昇順の列(両端を含む)。区間数ごとに1回だけ作って使い回す。
function uniformTs(segments: number): readonly number[] {
  const cached = uniformTsCache.get(segments);
  if (cached) return cached;
  const ts = Array.from({ length: segments + 1 }, (_, i) => i / segments);
  uniformTsCache.set(segments, ts);
  return ts;
}

// 1区間に許す t 幅の下限。同じ点を返し続ける sample では逸脱が分割しても下がらないので、
// その区間へ頂点予算を吸わせないための安全弁。
const MIN_T_SPAN = 2 ** -24;

// 離散サンプルとしてしか手に入らない曲線の節点列。ts は節点の曲線パラメータ(昇順、先頭 0・
// 末尾 1)、positions と tangents は各節点の位置と d(位置)/d(パラメータ) を [x, y, z] の順に
// 並べた長さ ts.length * 3 の列。
export interface CurveKnots {
  readonly ts: readonly number[];
  readonly positions: readonly number[];
  readonly tangents: readonly number[];
}

// 点 p を線分 ab へ射影した点(線分の外へ出るぶんは端点へ丸める)を out へ書く。
function projectToSegment(
  px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const lenSq = lenSq3(dx, dy, dz);
  const t = lenSq > 0
    ? clamp01(((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / lenSq)
    : 0;
  return out.set(ax + dx * t, ay + dy * t, az + dz * t);
}

export class Curve {
  public readonly object: THREE.Object3D;
  private readonly line: THREE.LineSegments;
  private readonly geom: THREE.BufferGeometry;
  private readonly mat: THREE.LineBasicMaterial;
  private readonly positions: Float32Array;
  private readonly indices: Uint32Array;
  private readonly maxVertices: number;
  private readonly maxSegments: number;
  private readonly lineDistances: Float32Array | null;
  private vertexCount = 0;
  private wantVisible = true;

  // 直近にマテリアルと線へ反映済みの見た目。
  private appliedStyle: LineStyle;

  // 適応分割で焼いた頂点(sample の座標系)。localCam を差し引く前の値なので倍精度で持つ。
  private readonly bakedLocal: Float64Array;
  // 頂点ごとの色。位置と同じ生成順。
  private readonly bakedColor: Float32Array;
  // 各頂点の曲線上の位置 t。位置と同じ生成順。
  private readonly ts: Float64Array;
  // 焼いた頂点を t 昇順に繋ぐ連結リスト(終端は -1)。頂点そのものは生成順に並ぶ。
  private readonly nextVertex: Int32Array;
  private bakedCount = 0;
  // 直近に渡された曲線。
  private sampler: CurveSampler | null = null;
  // 直近に setHermiteCurve が受け取った節点列と、そこから組んだ曲線。同じ節点列(参照が同じ)
  // の間は使い回す。
  private hermiteKnots: CurveKnots | null = null;
  private hermite: HermiteCurve | null = null;

  // sample の座標系で見たカメラ位置。頂点バッファ(f32)へはこれを差し引いて書き、f32 の
  // 量子化誤差をカメラの近くで小さく保つ。
  private readonly localCam = new THREE.Vector3();

  // setTransform が要求した sample→ワールドの変換。line の変換は localCam のぶんずれているので、
  // sample の座標系の計算はこちらを使う。
  private readonly reqPosition = new THREE.Vector3();
  private readonly reqQuaternion = new THREE.Quaternion();

  private readonly scratchA = new THREE.Vector3();
  private readonly scratchM = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();
  private readonly scratchStyleColor = new THREE.Color();
  private readonly scratchWorld = new THREE.Vector3();
  private readonly scratchFoot = new THREE.Vector3();
  private readonly scratchNearest = new THREE.Vector3();
  private readonly scratchInvQuat = new THREE.Quaternion();
  private readonly scratchCamWorld = new THREE.Vector3();

  // 未分割の区間を逸脱の大きい順に取り出す待ち行列。区間はその左端の頂点番号で表し、
  // 右端は nextVertex から辿る。
  private readonly pending: MaxHeap;

  // 初期頂点に置ける頂点数の上限。
  private readonly maxInitialVertices: number;

  // maxVertices は頂点数の上限で、適応分割が収束しない曲線の描画コストを抑える。style.dash が
  // あれば破線になる。
  public constructor(style: LineStyle, maxVertices: number = DEFAULT_MAX_VERTICES) {
    const { color, opacity, renderOrder, dash } = style;
    this.maxVertices = maxVertices;
    this.maxInitialVertices = Math.max(INITIAL_SEGMENTS + 1, Math.floor(maxVertices * MAX_INITIAL_VERTEX_RATIO));
    this.maxSegments = Math.max(0, maxVertices - 1);
    this.positions = new Float32Array(maxVertices * 3);
    this.bakedLocal = new Float64Array(maxVertices * 3);
    this.bakedColor = new Float32Array(maxVertices * 3);
    this.ts = new Float64Array(maxVertices);
    this.nextVertex = new Int32Array(maxVertices);
    this.pending = new MaxHeap(maxVertices);
    this.indices = new Uint32Array(this.maxSegments * 2);
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    // 色属性は最初から束縛する。束縛済みのジオメトリへ後から足した属性は描画へ反映されない。
    this.geom.setAttribute('color', new THREE.BufferAttribute(this.bakedColor, 3));
    this.geom.setIndex(new THREE.BufferAttribute(this.indices, 1));
    this.geom.setDrawRange(0, 0);

    if (dash) {
      this.lineDistances = new Float32Array(maxVertices);
      this.geom.setAttribute('lineDistance', new THREE.BufferAttribute(this.lineDistances, 1));
    } else {
      this.lineDistances = null;
    }

    // 頂点カラーは常に有効にする(切り替えるとシェーダが組み直される)。色の無い曲線は白を焼く。
    this.mat = dash
      ? new THREE.LineDashedMaterial({
        color, transparent: true, opacity, depthWrite: false, vertexColors: true,
        dashSize: dash.dashSize, gapSize: dash.gapSize,
      })
      : new THREE.LineBasicMaterial({
        color, transparent: true, opacity, depthWrite: false, vertexColors: true,
      });

    this.line = new THREE.LineSegments(this.geom, this.mat);
    // 折れ線は表示値なので 3D UI パスへ置く。
    markOverlay(this.line);
    this.line.renderOrder = renderOrder;
    this.line.visible = false;
    // 外接球は初期値(全頂点ゼロ)のまま更新されないので、フラスタム判定を切る。
    this.line.frustumCulled = false;
    this.object = this.line;
    this.appliedStyle = style;
  }

  // sample のローカル座標系における点での m/px。指定された変換行列でワールド座標系へ変換してから換算する。
  private scaleAtLocal(cam: CameraScale, lx: number, ly: number, lz: number): number {
    this.scratchWorld.set(lx, ly, lz).applyQuaternion(this.reqQuaternion).add(this.reqPosition);
    return cam.at(this.scratchWorld.x, this.scratchWorld.y, this.scratchWorld.z);
  }

  // カメラのワールド位置を sample の座標系へ戻して localCam へ書く。
  private updateLocalCam(cam: CameraScale): void {
    this.scratchInvQuat.copy(this.reqQuaternion).invert();
    this.localCam.copy(cam.position).sub(this.reqPosition).applyQuaternion(this.scratchInvQuat);
  }

  // 要求された変換に、頂点から差し引いた localCam を戻して、line の実際の
  // position/quaternion を書き直す。
  private applyTransform(): void {
    this.line.quaternion.copy(this.reqQuaternion);
    this.scratchCamWorld.copy(this.localCam).applyQuaternion(this.reqQuaternion);
    this.line.position.copy(this.reqPosition).add(this.scratchCamWorld);
  }

  // 位置 t の頂点を追加し、そのインデックスを返す。連結リストの前後ポインタ更新はこれに含まない。
  private pushVertex(t: number, x: number, y: number, z: number, colorAt?: CurveColorSampler): number {
    const i = this.bakedCount++;
    this.ts[i] = t;
    const o = i * 3;
    this.bakedLocal[o] = x;
    this.bakedLocal[o + 1] = y;
    this.bakedLocal[o + 2] = z;
    this.bakeColor(i, t, colorAt);
    return i;
  }

  // 頂点 i の色を色バッファへ書く。colorAt が無ければ白を焼く。
  private bakeColor(i: number, t: number, colorAt?: CurveColorSampler): void {
    if (colorAt) colorAt(t, this.scratchColor);
    else this.scratchColor.setScalar(1);
    const o = i * 3;
    this.bakedColor[o] = this.scratchColor.r;
    this.bakedColor[o + 1] = this.scratchColor.g;
    this.bakedColor[o + 2] = this.scratchColor.b;
  }

  // 左端が頂点 seg の区間を弦で代用したときの逸脱。サジッタと折れ角をそれぞれ目標との比に
  // して大きい方を採るので、単位の違う2つの基準が1つの順序に乗り、1 を超える区間が分割に値する。
  private segmentError(seg: number, sample: CurveSampler, cam: CameraScale): number {
    const right = this.nextVertex[seg]!;
    const t0 = this.ts[seg]!, t1 = this.ts[right]!;
    if (t1 - t0 <= MIN_T_SPAN) return 0;

    const a = seg * 3, b = right * 3;
    const x0 = this.bakedLocal[a]!, y0 = this.bakedLocal[a + 1]!, z0 = this.bakedLocal[a + 2]!;
    const x1 = this.bakedLocal[b]!, y1 = this.bakedLocal[b + 1]!, z1 = this.bakedLocal[b + 2]!;
    sample((t0 + t1) / 2, this.scratchM);
    const mx = this.scratchM.x, my = this.scratchM.y, mz = this.scratchM.z;

    const foot = projectToSegment(mx, my, mz, x0, y0, z0, x1, y1, z1, this.scratchFoot);
    const sagitta = Math.hypot(mx - foot.x, my - foot.y, mz - foot.z);
    // サジッタを画面上の大きさへ直す尺度は、弦のうちカメラに最も近い点で測る。1区間は軌道の
    // 何分の一もの長さを持つので、中点で測ると、カメラの至近を通る弦のずれを何十倍も小さく
    // 見積もって分割が止まり、線が対象から離れたまま残る。
    const nearest = projectToSegment(
      this.localCam.x, this.localCam.y, this.localCam.z, x0, y0, z0, x1, y1, z1, this.scratchNearest);
    const mpp = this.scaleAtLocal(cam, nearest.x, nearest.y, nearest.z);
    const sagittaPx = mpp > 0 ? sagitta / mpp : 0;

    const ax = mx - x0, ay = my - y0, az = mz - z0;
    const bx = x1 - mx, by = y1 - my, bz = z1 - mz;
    const aLen = Math.hypot(ax, ay, az), bLen = Math.hypot(bx, by, bz);
    const turn = aLen > 0 && bLen > 0
      ? acosClamped((ax * bx + ay * by + az * bz) / (aLen * bLen))
      : 0;

    return Math.max(sagittaPx / MAX_SAGITTA_PX, turn / MAX_EDGE_TURN);
  }

  // 初期頂点列から始めて、逸脱が最大の区間から順に二分していく。予算が尽きて打ち切っても残りの
  // 区間の逸脱は最後に分割した区間以下なので、劣化は曲線全体が一様に粗くなる方向へ向かう。
  private rebake(sample: CurveSampler, ts: ArrayLike<number>, cam: CameraScale, colorAt?: CurveColorSampler): void {
    // 初期頂点を ts の位置に置き、隣どうしを連結リストで繋いで待ち行列へ積む。
    this.bakedCount = 0;
    this.pending.clear();
    const segmentCount = ts.length - 1;
    for (let i = 0; i <= segmentCount; i++) {
      const t = ts[i]!;
      sample(t, this.scratchA);
      this.pushVertex(t, this.scratchA.x, this.scratchA.y, this.scratchA.z, colorAt);
      this.nextVertex[i] = i < segmentCount ? i + 1 : -1;
    }
    for (let i = 0; i < segmentCount; i++) this.pending.push(this.segmentError(i, sample, cam), i);

    // 逸脱が目標を超える区間を、頂点予算が尽きるまで中点で二分し続ける。
    while (this.pending.topScore > 1 && this.bakedCount < this.maxVertices) {
      const left = this.pending.pop();
      const right = this.nextVertex[left]!;
      const tm = (this.ts[left]! + this.ts[right]!) / 2;
      sample(tm, this.scratchM);
      const mid = this.pushVertex(tm, this.scratchM.x, this.scratchM.y, this.scratchM.z, colorAt);
      this.nextVertex[mid] = right;
      this.nextVertex[left] = mid;
      this.pending.push(this.segmentError(left, sample, cam), left);
      this.pending.push(this.segmentError(mid, sample, cam), mid);
    }
  }

  // 閉じた式で書ける曲線を描く。sample は t∈[0,1] で曲線上の点を返す滑らかな関数、camera と
  // viewportHeight [CSS px] は画面上の目標を実距離へ換算するための現在の描画カメラと描画先の
  // 高さ。initialSegments は適応分割を始める区間数 — 適応分割は弦の中点しか見ないので、1区間に
  // 何周分も入る曲線では中点が偶然曲線上に乗り、区間全体が誤って直線と判定されてしまう。「1区間が
  // 曲線の半周を超えない」下限を渡してそれを防ぐ。colorAt は線の中で色が変わるときだけ渡す。
  public setAnalyticCurve(
    sample: CurveSampler, camera: THREE.Camera, viewportHeight: number,
    initialSegments?: number, colorAt?: CurveColorSampler,
  ): void {
    const requested = Math.max(INITIAL_SEGMENTS, initialSegments ?? 0);
    this.setCurve(
      sample, uniformTs(Math.min(requested, this.maxInitialVertices - 1)), camera, viewportHeight, colorAt);
  }

  // 離散サンプルとしてしか手に入らない曲線を、節点間を3次エルミートで埋めて描く。節点は
  // そのまま初期頂点になる。camera・viewportHeight・colorAt の意味は setAnalyticCurve と同じ。
  public setHermiteCurve(
    knots: CurveKnots, camera: THREE.Camera, viewportHeight: number, colorAt?: CurveColorSampler,
  ): void {
    let hermite = this.hermite;
    if (hermite === null || knots !== this.hermiteKnots) {
      hermite = buildHermiteCurve(knots, this.maxInitialVertices);
      this.hermite = hermite;
      this.hermiteKnots = knots;
    }
    this.setCurve(hermite.sample, hermite.ts, camera, viewportHeight, colorAt);
  }

  // いま描いている曲線を t∈[0,1] で評価する。曲線をまだ渡されていなければ原点を返す。
  public sampleAt(t: number, out: THREE.Vector3): void {
    if (this.sampler) this.sampler(t, out);
    else out.set(0, 0, 0);
  }

  // 渡された曲線を焼き、GPU バッファへ反映する。頂点の配り方も差し引く基準点もカメラに
  // 依存するので、呼ぶたびに焼き直す。
  private setCurve(
    sample: CurveSampler, ts: ArrayLike<number>, camera: THREE.Camera, viewportHeight: number,
    colorAt?: CurveColorSampler,
  ): void {
    this.sampler = sample;
    const cam = new CameraScale(camera, viewportHeight);
    this.updateLocalCam(cam);
    this.rebake(sample, ts, cam, colorAt);
    this.applyTransform();
    this.writePositions();
  }

  // 焼いた頂点(localCam 差し引き後)と描画範囲を GPU へ反映する。
  private writePositions(): void {
    const n = this.bakedCount;
    const { x: px, y: py, z: pz } = this.localCam;
    for (let i = 0; i < n; i++) {
      this.positions[i * 3] = this.bakedLocal[i * 3]! - px;
      this.positions[i * 3 + 1] = this.bakedLocal[i * 3 + 1]! - py;
      this.positions[i * 3 + 2] = this.bakedLocal[i * 3 + 2]! - pz;
    }
    // 頂点を上げてから、線分の並びと描画範囲を書き直す。
    this.vertexCount = n;
    (this.geom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geom.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    const segments = this.writeSegments();
    (this.geom.getIndex() as THREE.BufferAttribute).needsUpdate = true;
    this.geom.setDrawRange(0, segments * 2);
    this.applyVisible();
  }

  // 連結リストを辿って線分のインデックス対を書き、その本数を返す(破線なら始点からの累積距離も
  // 同じ走査で書く)。
  private writeSegments(): number {
    // 頂点 0 は t=0 の初期頂点なので、連結リストの先頭でもある。
    let count = 0;
    let dist = 0;
    for (let v = 0; ;) {
      if (this.lineDistances) this.lineDistances[v] = dist;
      const w = this.nextVertex[v]!;
      if (w < 0) break;
      this.indices[count * 2] = v;
      this.indices[count * 2 + 1] = w;
      count++;
      if (this.lineDistances) {
        const a = v * 3, b = w * 3;
        dist += Math.hypot(
          this.bakedLocal[b]! - this.bakedLocal[a]!,
          this.bakedLocal[b + 1]! - this.bakedLocal[a + 1]!,
          this.bakedLocal[b + 2]! - this.bakedLocal[a + 2]!,
        );
      }
      v = w;
    }
    if (this.lineDistances) {
      (this.geom.getAttribute('lineDistance') as THREE.BufferAttribute).needsUpdate = true;
    }
    return count;
  }

  // 曲線を持たない状態へ戻す。表示要求に関わらず何も描かれなくなる。
  public clear(): void {
    this.bakedCount = 0;
    this.sampler = null;
    this.hermiteKnots = null;
    this.hermite = null;
    this.vertexCount = 0;
    this.geom.setDrawRange(0, 0);
    this.applyVisible();
  }

  // 見た目をまとめて書き換える。適用済みの値と一致するなら何もしない。破線パターンは、破線として
  // 組んだ線にだけ効く。
  public setStyle(style: LineStyle): void {
    const applied = this.appliedStyle;
    if (applied.color === style.color
      && applied.opacity === style.opacity
      && applied.renderOrder === style.renderOrder
      && applied.dash?.dashSize === style.dash?.dashSize
      && applied.dash?.gapSize === style.dash?.gapSize) {
      return;
    }
    // 色はマテリアルを作り直さずに書き換え、同じ色ならシェーダの更新を立てない。
    this.scratchStyleColor.set(style.color);
    if (!this.mat.color.equals(this.scratchStyleColor)) {
      this.mat.color.copy(this.scratchStyleColor);
      this.mat.needsUpdate = true;
    }
    this.mat.opacity = style.opacity;
    this.line.renderOrder = style.renderOrder;
    if (style.dash && this.mat instanceof THREE.LineDashedMaterial) {
      this.mat.dashSize = style.dash.dashSize;
      this.mat.gapSize = style.dash.gapSize;
    }
    this.appliedStyle = style;
  }

  // サンプリング座標系をワールド座標系へ変換する位置・姿勢を指定する。
  public setTransform(position: THREE.Vector3, quaternion?: THREE.Quaternion): void {
    this.reqPosition.copy(position);
    if (quaternion) this.reqQuaternion.copy(quaternion);
    else this.reqQuaternion.identity();
    this.applyTransform();
  }

  // 表示を要求する。頂点数が2未満の間は隠れたままになる。
  public setVisible(v: boolean): void {
    this.wantVisible = v;
    this.applyVisible();
  }

  // 折れ線は2点以上ないと描けないので、頂点数が足りるまでは表示要求を保留する。
  private applyVisible(): void {
    this.line.visible = this.wantVisible && this.vertexCount >= 2;
  }

  // ジオメトリとマテリアルを解放する。以後この曲線は描けない。
  public dispose(): void {
    this.geom.dispose();
    this.mat.dispose();
  }
}

// 離散サンプルの節点列から、節点間を3次エルミート(両端の位置を通り、両端の接線を持つ)で埋めた
// 曲線を組む。

// 節点列から組んだ曲線。ts は間引いたあとの節点のパラメータ列(昇順、先頭 0・末尾 1)。
export interface HermiteCurve {
  readonly sample: CurveSampler;
  readonly ts: ArrayLike<number>;
}

// knots の節点間を3次エルミートで埋めた曲線を組む。節点が maxCount 個を超えるぶんは元の並びの
// 上で等間隔に間引く(両端は残すので定義域は縮まない)。節点が2個未満か、パラメータが昇順で
// なければ例外を投げる。
export function buildHermiteCurve(knots: CurveKnots, maxCount: number): HermiteCurve {
  const source = knots.ts;
  if (source.length < 2) throw new Error(`Curve: 節点が ${source.length} 個では曲線にならない`);
  const last = source.length - 1;
  const count = Math.min(source.length, maxCount);
  const ts = new Float64Array(count);
  const positions = new Float64Array(count * 3);
  const tangents = new Float64Array(count * 3);
  // 節点を等間隔に間引きながら写し、昇順を確かめる。
  for (let i = 0; i < count; i++) {
    const j = count === source.length ? i : Math.round((i * last) / (count - 1));
    ts[i] = source[j]!;
    if (i > 0 && ts[i]! <= ts[i - 1]!) throw new Error(`Curve: 節点のパラメータが昇順でない (i=${j})`);
    for (let k = 0; k < 3; k++) {
      positions[i * 3 + k] = knots.positions[j * 3 + k]!;
      tangents[i * 3 + k] = knots.tangents[j * 3 + k]!;
    }
  }

  // 節点区間の両端の位置と接線から、区間内を3次エルミートで埋める。
  const sample: CurveSampler = (t, out) => {
    // t を含む区間 [i, i+1] を二分探索で引く。両端の外は端の区間へ寄せる。
    let lo = 0, hi = count - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ts[mid]! <= t) lo = mid; else hi = mid - 1;
    }
    const h = ts[lo + 1]! - ts[lo]!;
    const s = clamp01((t - ts[lo]!) / h);
    // エルミート基底の重み。接線の項は区間幅 h を掛けて、区間内の変数 s の微分へ直す。
    const s2 = s * s, s3 = s2 * s;
    const w0 = 2 * s3 - 3 * s2 + 1, w1 = (s3 - 2 * s2 + s) * h;
    const w2 = -2 * s3 + 3 * s2, w3 = (s3 - s2) * h;
    const a = lo * 3, b = a + 3;
    out.set(
      w0 * positions[a]! + w1 * tangents[a]! + w2 * positions[b]! + w3 * tangents[b]!,
      w0 * positions[a + 1]! + w1 * tangents[a + 1]! + w2 * positions[b + 1]! + w3 * tangents[b + 1]!,
      w0 * positions[a + 2]! + w1 * tangents[a + 2]! + w2 * positions[b + 2]! + w3 * tangents[b + 2]!,
    );
  };
  return { sample, ts };
}
