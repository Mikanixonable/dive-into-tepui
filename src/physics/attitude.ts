// 剛体姿勢力学: クォータニオン + 機体座標系角速度をオイラーの運動方程式で積分。
// 非対称な慣性主軸を与えると中間軸まわりの回転が不安定化し、
// ジャニベコフ効果(デブリの周期的な反転)が自然に現れる。
import { clamp } from '../math/scalar';
import { type Vec3, add, addScaled, cross, len, scale, sub, v3, type SerializedVec3 } from '../math/vec3';
import { type Quat, qMul, qNormalize, qFromAxisAngle, qInvert, qRotate, qFromForwardUp } from '../math/quat';

export interface Attitude {
  readonly q: Quat; // 機体座標系 → ワールドの回転
  readonly w: Vec3; // 機体座標系での角速度 [rad/s]
  readonly inertia: Vec3; // 主慣性モーメント(対角、相対値でよい)
}

// 直列化された姿勢・角速度へ、復元する個体の主慣性モーメントを添えて姿勢へ戻す。
export function deserializeAttitude(
  serialized: { readonly q: Quat; readonly w: SerializedVec3 }, inertia: Vec3,
): Attitude {
  return { q: { ...serialized.q }, w: v3(serialized.w.x, serialized.w.y, serialized.w.z), inertia };
}

// 基準点の速度に、基準点から機体座標系で local だけ離れた点の回転速度 ω×r を足した、
// その点の速度。att.w は機体座標系の角速度 [rad/s]。
export function pointVelocityLocal(baseVelocity: Vec3, att: Attitude, local: Vec3): Vec3 {
  return add(baseVelocity, qRotate(att.q, cross(att.w, local)));
}

// 基準点の速度に、基準点から fromBase だけ離れた点の回転速度 ω×r を足した、その点の速度。
// 3つのベクトルはすべて同じ座標系の成分で与える。
export function pointVelocityAt(baseVelocity: Vec3, omegaWorld: Vec3, fromBase: Vec3): Vec3 {
  return add(baseVelocity, cross(omegaWorld, fromBase));
}

const ATT_MAX_SUB_DT = 0.04; // 姿勢積分の最大刻み [s]
// 姿勢LODの計算量上限。通常物理域(最大dt=0.1s×warp4=0.4s)は10step以内なので
// 全区間をRK4、高warpだけ最大0.48sの剛体力学＋残時間coastになる。
export const ATT_MAX_DYNAMIC_STEPS = 12;

// オイラーの運動方程式(主軸系): I ω̇ = (I ω) × ω + τ
function eulerRates(I: Vec3, w: Vec3, tq: Vec3): Vec3 {
  return v3(
    (tq.x + (I.y - I.z) * w.y * w.z) / I.x,
    (tq.y + (I.z - I.x) * w.z * w.x) / I.y,
    (tq.z + (I.x - I.y) * w.x * w.y) / I.z,
  );
}

// 主慣性モーメント I と角速度 w から回転運動エネルギーを求める。
function kineticEnergy(I: Vec3, w: Vec3): number {
  return 0.5 * (I.x * w.x * w.x + I.y * w.y * w.y + I.z * w.z * w.z);
}

// トルク(機体座標系)を与えて姿勢を dt 進めた新しい Attitude を返す(att は書き換えない)。
// ジャイロ項は単純な前進オイラーだと発散するため ω を RK4 で積分し、
// トルクなしの場合は回転運動エネルギーを保存するよう射影して
// 長時間タンブリングしても |ω| が有界に留まるようにする。
export function stepAttitude(att: Attitude, torque: Vec3, dt: number): Attitude {
  const I = att.inertia;
  const torqueFree =
    torque.x === 0 && torque.y === 0 && torque.z === 0;
  let w = att.w;
  let q = att.q;
  // 剛体のω変化は一定数までRK4で解き、極端なwarpの残時間は最後のωによるcoastとして進める。
  let remaining = dt;
  let dynamicSteps = 0;
  while (remaining > 1e-9) {
    const wMag = len(w);
    // 高速回転ほど刻みを細かく(ω·h ≲ 0.25 rad)
    const h = Math.min(remaining, ATT_MAX_SUB_DT, wMag > 1e-6 ? 0.25 / wMag : ATT_MAX_SUB_DT);
    remaining -= h;
    dynamicSteps++;

    const e0 = kineticEnergy(I, w);
    const k1 = eulerRates(I, w, torque);
    const k2 = eulerRates(I, addScaled(w, k1, h / 2), torque);
    const k3 = eulerRates(I, addScaled(w, k2, h / 2), torque);
    const k4 = eulerRates(I, addScaled(w, k3, h), torque);

    const wOld = w;
    w = v3(
      w.x + (h / 6) * (k1.x + 2 * k2.x + 2 * k3.x + k4.x),
      w.y + (h / 6) * (k1.y + 2 * k2.y + 2 * k3.y + k4.y),
      w.z + (h / 6) * (k1.z + 2 * k2.z + 2 * k3.z + k4.z),
    );

    // エネルギー射影(トルクなしの剛体は T = ½ωᵀIω が厳密に保存される)
    if (torqueFree && e0 > 1e-12) {
      const e1 = kineticEnergy(I, w);
      if (e1 > 1e-12) w = scale(w, Math.sqrt(e0 / e1));
    }

    // 機体座標系の角速度なので右から乗算: q ← q ⊗ Δq(ω̄ h)
    const avg = scale(add(wOld, w), 0.5);
    const aMag = len(avg);
    if (aMag > 1e-12) {
      const dq = qFromAxisAngle(scale(avg, 1 / aMag), aMag * h);
      q = qNormalize(qMul(q, dq));
    }

    if (dynamicSteps >= ATT_MAX_DYNAMIC_STEPS && remaining > 1e-9) {
      const coastMag = len(w);
      if (coastMag > 1e-12) {
        const coastAngle = (coastMag * remaining) % (Math.PI * 2);
        q = qNormalize(qMul(q, qFromAxisAngle(scale(w, 1 / coastMag), coastAngle)));
      }
      remaining = 0;
    }
  }
  return { q, w, inertia: I };
}

// 回転する基準系。慣性系から見た姿勢 q と角速度 omega [rad/s](ECI 成分)。
export interface RotatingFrame {
  readonly q: Quat;
  readonly omega: Vec3;
}

// 姿勢 att のうち、基準系に対する機体座標系の相対角速度 [rad/s]。基準系に対して静止していれば 0。
export function relativeSpin(att: Attitude, frame: RotatingFrame): Vec3 {
  return sub(att.w, qRotate(qInvert(att.q), frame.omega));
}

// 回転する基準系 from から to へ dt の間に進みながら、姿勢を進める。基準系の中で相対姿勢を
// stepAttitude で積分し、結果を to の基準系へ戻す。絶対の q と w は引き続き絶対値で返す。
// 基準系の回転そのものは from と to の姿勢から厳密に与えるので、大きな dt でも基準系へ同期したまま進む。
export function stepAttitudeInFrame(
  att: Attitude, torque: Vec3, dt: number, from: RotatingFrame, to: RotatingFrame,
): Attitude {
  const relQ = qMul(qInvert(from.q), att.q);
  const rel = stepAttitude({ q: relQ, w: relativeSpin(att, from), inertia: att.inertia }, torque, dt);
  const q = qNormalize(qMul(to.q, rel.q));
  return { q, w: add(rel.w, qRotate(qInvert(q), to.omega)), inertia: att.inertia };
}

// 現在姿勢 q を目標 forward/up へ合わせるための誤差回転。angle は [-π, π]、axisBody は
// 機体座標系での回転軸(単位ベクトル)。目標が特異(fwd と up がほぼ平行)なら null。
export function attitudeAlignError(desiredFwd: Vec3, desiredUp: Vec3, q: Quat): { angle: number; axisBody: Vec3 } | null {
  const qDesired = qFromForwardUp(desiredFwd, desiredUp);
  if (!qDesired) return null;
  const qCurInv = qInvert(q);
  // ワールド系での誤差回転: qCurrent を qDesired へ重ねる回転
  const qErr = qMul(qDesired, qCurInv);
  const w = clamp(qErr.w, -1, 1);
  let angle = 2 * Math.acos(w);
  if (angle > Math.PI) angle -= 2 * Math.PI;
  const s = Math.sqrt(Math.max(0, 1 - w * w));
  const axisWorld = s > 1e-6 ? v3(qErr.x / s, qErr.y / s, qErr.z / s) : v3(1, 0, 0);
  const axisBody = qRotate(qCurInv, axisWorld);
  return { angle, axisBody };
}

// desiredFwd/desiredUp へ機首を向けるPD制御トルクを機体座標系で算出する。kp/kd は制御ゲイン。
// 特異姿勢（desiredFwd と desiredUp が平行）の場合はゼロベクトルを返す。
export function attitudeAlignTorque(
  desiredFwd: Vec3, desiredUp: Vec3, att: Attitude, kp: number, kd: number,
): Vec3 {
  const err = attitudeAlignError(desiredFwd, desiredUp, att.q);
  if (!err) return v3();
  const { angle, axisBody } = err;
  const I = att.inertia;
  return v3(
    (kp * angle * axisBody.x - kd * att.w.x) * I.x,
    (kp * angle * axisBody.y - kd * att.w.y) * I.y,
    (kp * angle * axisBody.z - kd * att.w.z) * I.z,
  );
}
