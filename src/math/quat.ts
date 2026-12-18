// クォータニオンの代数と、ベクトル/基底からの組み立て。回転そのものを表す道具で、
// 何を回すか(剛体・カメラ・座標系)は知らない。
import { clamp, lerp } from './scalar';
import { type Vec3, cross, dot, lenSq, norm, v3 } from './vec3';

// 回転の基準となる局所基底。qFromForwardUp / qFromBasis が組む回転は、この3本を渡された
// 前方向・上方向・右方向へ変換する。
export const LOCAL_FORWARD = v3(0, 0, 1);
export const LOCAL_UP = v3(0, 1, 0);
export const LOCAL_RIGHT = v3(1, 0, 0);

// Vec3 と同じく不変。回転を更新するときは新しい Quat を作って差し替える。
export interface Quat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

// 回さない回転。
export const Q_IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

// 全成分が有限値(NaN / ±Infinity でない)か。
export function finiteQuat(q: Quat): boolean {
  return Number.isFinite(q.x) && Number.isFinite(q.y)
    && Number.isFinite(q.z) && Number.isFinite(q.w);
}

// 有限で、かつ長さがゼロでない回転か。正規化して回転として使えるかの判定。
export function finiteNonzeroQuat(q: Quat): boolean {
  return finiteQuat(q) && Math.hypot(q.x, q.y, q.z, q.w) > 1e-12;
}

// クォータニオンの積 a ⊗ b を返す。
export function qMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

// 内積。単位クォータニオンどうしでは回転角の半分の余弦になる(符号は q と -q で反転する)。
export function qDot(a: Quat, b: Quat): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

// クォータニオンを単位長へ正規化する。ノルムがほぼ0なら単位クォータニオンを返す。
export function qNormalize(q: Quat): Quat {
  // 先に最大成分で割るので、極端に大きい入力でも二乗が overflow しない。
  const scale = Math.max(Math.abs(q.x), Math.abs(q.y), Math.abs(q.z), Math.abs(q.w));
  if (!Number.isFinite(scale) || scale < 1e-12) return Q_IDENTITY;
  const x = q.x / scale;
  const y = q.y / scale;
  const z = q.z / scale;
  const w = q.w / scale;
  const l = Math.sqrt(x * x + y * y + z * z + w * w);
  if (!Number.isFinite(l) || l < 1e-12) return Q_IDENTITY;
  return { x: x / l, y: y / l, z: z / l, w: w / l };
}

// a から b へ、同じ回転を表す符号を除いて最短経路で球面線形補間する。
// 入力と出力は常に単位クォータニオンで、t は補間率(通常は [0, 1])。
export function qSlerp(a: Quat, b: Quat, t: number): Quat {
  const start = qNormalize(a);
  let end = qNormalize(b);
  let cosine = qDot(start, end);

  // q と -q は同じ回転なので、内積を正にして長い経路を避ける。
  if (cosine < 0) {
    end = { x: -end.x, y: -end.y, z: -end.z, w: -end.w };
    cosine = -cosine;
  }
  // 丸め誤差で acos の定義域を出ないようにする。
  cosine = clamp(cosine, -1, 1);

  if (t === 0) return start;
  if (t === 1) return end;

  // 角度が小さいと sin(theta) による除算が不安定なので、正規化した lerp に退避する。
  if (cosine > 0.9995) {
    return qNormalize({
      x: lerp(start.x, end.x, t),
      y: lerp(start.y, end.y, t),
      z: lerp(start.z, end.z, t),
      w: lerp(start.w, end.w, t),
    });
  }

  const theta = Math.acos(cosine);
  const sinTheta = Math.sin(theta);
  const startWeight = Math.sin((1 - t) * theta) / sinTheta;
  const endWeight = Math.sin(t * theta) / sinTheta;
  return qNormalize({
    x: start.x * startWeight + end.x * endWeight,
    y: start.y * startWeight + end.y * endWeight,
    z: start.z * startWeight + end.z * endWeight,
    w: start.w * startWeight + end.w * endWeight,
  });
}

// 軸 axis(単位ベクトル)まわりに angle [rad] 回転するクォータニオンを作る。
export function qFromAxisAngle(axis: Vec3, angle: number): Quat {
  const h = angle / 2;
  const s = Math.sin(h);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(h) };
}

// 単位クォータニオンの逆(共役)
export function qInvert(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

// a を b へ重ねる最小回転(a, b は単位ベクトル)
export function qFromUnitVectors(a: Vec3, b: Vec3): Quat {
  const d = dot(a, b);
  if (d > 1 - 1e-12) return Q_IDENTITY;
  if (d < -1 + 1e-6) {
    // ほぼ反平行: a と直交する任意軸まわりに 180° 回転
    let axis = cross(v3(1, 0, 0), a);
    if (lenSq(axis) < 1e-6) axis = cross(v3(0, 1, 0), a);
    return qFromAxisAngle(norm(axis), Math.PI);
  }
  const axis = cross(a, b);
  const s = Math.sqrt((1 + d) * 2);
  const invs = 1 / s;
  return { x: axis.x * invs, y: axis.y * invs, z: axis.z * invs, w: s * 0.5 };
}

// v_world = q ⊗ v ⊗ q*
export function qRotate(q: Quat, v: Vec3): Vec3 {
  const { x, y, z, w } = q;
  // t = 2 * (q_vec × v)
  const tx = 2 * (y * v.z - z * v.y);
  const ty = 2 * (z * v.x - x * v.z);
  const tz = 2 * (x * v.y - y * v.x);
  // v + w*t + q_vec × t
  return v3(
    v.x + w * tx + (y * tz - z * ty),
    v.y + w * ty + (z * tx - x * tz),
    v.z + w * tz + (x * ty - y * tx),
  );
}

// 機首方向(+Z)と上方向の基準(+Y)から姿勢クォータニオンを構築する。
// up は fwd と直交していなくてよい(再直交化する)。fwd と up がほぼ平行で
// 基底が定まらない(特異点)場合は null を返す。
export function qFromForwardUp(fwd: Vec3, up: Vec3): Quat | null {
  const z = norm(fwd);
  const xRaw = cross(norm(up), z);
  if (lenSq(xRaw) < 1e-9) return null;
  const x = norm(xRaw);
  const y = cross(z, x);
  // 列 (x, y, z) の回転行列 → クォータニオン(Shepperd 法: 最大対角成分で分岐)
  const m00 = x.x, m01 = y.x, m02 = z.x;
  const m10 = x.y, m11 = y.y, m12 = z.y;
  const m20 = x.z, m21 = y.z, m22 = z.z;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return { x: (m21 - m12) * s, y: (m02 - m20) * s, z: (m10 - m01) * s, w: 0.25 / s };
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return { x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s, w: (m21 - m12) / s };
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return { x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s, w: (m02 - m20) / s };
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return { x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s, w: (m10 - m01) / s };
}

// qFromForwardUp と同じ回転。基底が定まらない入力(平行・零ベクトル)には単位回転を返す。
export function qFromBasis(fwd: Vec3, up: Vec3): Quat {
  return qFromForwardUp(fwd, up) ?? Q_IDENTITY;
}

// 一様分布のランダムな回転クォータニオンを返す。rand は [0,1) の乱数生成器。
export function randomQuat(rand: () => number = Math.random): Quat {
  // Shoemake の一様ランダム回転
  const u1 = rand();
  const u2 = rand() * Math.PI * 2;
  const u3 = rand() * Math.PI * 2;
  const s1 = Math.sqrt(1 - u1);
  const s2 = Math.sqrt(u1);
  return {
    x: s1 * Math.sin(u2),
    y: s1 * Math.cos(u2),
    z: s2 * Math.sin(u3),
    w: s2 * Math.cos(u3),
  };
}
