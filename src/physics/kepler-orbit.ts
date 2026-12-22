// 中心天体まわりの軌道を、基準面に固定したケプラー要素と角度の永年変化率で表したものの評価。
// 恒星/惑星/衛星のどの分類にも属さない、純粋な軌道の数学。
// 角度は平均黄経 L(公転周期でちょうど1周)→ 平均近点角 M = L − ϖ → 真近点角 ν の順に組む。
// 昇交点・近点はどちらも歳差するので、L を軌道面内の角(昇交点からの緯度引数 u)へ直接
// 使うと公転が歳差ぶんだけ遅速し、長期積分で位置が大きくずれる。
// 傾斜・昇交点・近点はすべて basisToEci が指す基準面(黄道面、あるいは親惑星の赤道面)の上で測る。
// 位置・速度も軌道法線も回転基準系も、この1つの回転だけを経由して ECI へ出る。
import { DEG_TO_RAD, HALF_PI, wrapAngle } from '../math/angle';
import { AU } from './astronomical-unit';
import { SECONDS_PER_DAY } from './time';
import { type Quat, qFromAxisAngle, qMul, qRotate } from '../math/quat';
import { Q_ECL_TO_ECI } from './ecliptic';
import { eccentricAnomalyFromMean, positionFromOrbitalElements } from './elements';
import { type KinematicState, kinematicState } from './kinematic-state';
import { type Vec3, addScaled, cross, lenSq, norm, scale, v3 } from '../math/vec3';
import type { FrameRotation } from './celestial-body';

export const JULIAN_CENTURY = 100 * 365.25 * SECONDS_PER_DAY; // [s]

// 基準面座標系(x = 基準面上の要素の原点方向、z = 基準面の法線)の基底軸。
const BASIS_ORIGIN: Vec3 = v3(1, 0, 0);
const BASIS_POLE: Vec3 = v3(0, 0, 1);

// Z 上向きの基準面基底 → Y 上向きの基底。positionFromOrbitalElements は Y=極 を前提とするので、
// 基準面座標の要素からこの回転を挟んで基準面基底へ戻す。
const Q_ZUP_TO_YUP: Quat = qFromAxisAngle(BASIS_ORIGIN, HALF_PI);

// 既定の基準面 = 黄道面。惑星と月の要素はこの面の上で与えられる。
export const ECLIPTIC_BASIS: Quat = Q_ECL_TO_ECI;

export interface KeplerOrbit {
  readonly basisToEci: Quat; // 基準面座標系(z = 基準面の法線)→ ECI
  readonly a: number; // t=0 の軌道長半径 [m]
  readonly aRate: number; // 軌道長半径の変化率 [m/s]
  readonly e: number; // t=0 の離心率
  readonly eRate: number; // 離心率の変化率 [1/s]
  readonly inc: number; // t=0 の基準面に対する傾斜 [rad]
  readonly incRate: number; // 傾斜の変化率 [rad/s]
  readonly raan0: number; // t=0 の昇交点黄経 [rad]
  readonly raanRate: number; // 昇交点の変化率 [rad/s]
  readonly lonPeri0: number; // t=0 の近点黄経 ϖ [rad]
  readonly lonPeriRate: number; // 近点の変化率 [rad/s]
  readonly l0: number; // t=0 の平均黄経 L [rad]
  readonly lRate: number; // 平均黄経の変化率 [rad/s](= 2π/公転周期)
}

interface OrbitAngles {
  readonly a: number;
  readonly e: number;
  readonly inc: number;
  readonly raan: number;
  readonly argp: number;
  readonly nu: number;
  readonly nuRate: number;
  readonly rDot: number; // 動径方向の速さ [m/s]
  readonly u: number;
  readonly uMean: number; // 平均近点角に対応する昇交点からの角(= L − Ω)
  readonly uRate: number;
}

// ν̇ と ṙ は離心近点角 E の軌道面内座標 (a(cosE−e), a√(1−e²)sinE) を陽に時間微分して求める —
// 標準の ν̇ = Ṁ(1+e cosν)²/(1−e²)^1.5 は a・e を定数とみなした式なので、aRate/eRate ≠ 0(惑星
// 要素の永年変化)では長半径の変化とケプラー方程式の e 依存ぶんが ν̇/ṙ から抜け落ちる。
function orbitAngles(orbit: KeplerOrbit, t: number): OrbitAngles {
  // 各要素を t=0 の値 + 永年変化率×t で t 時点へ進める。
  const a = orbit.a + orbit.aRate * t;
  const e = orbit.e + orbit.eRate * t;
  const inc = orbit.inc + orbit.incRate * t;
  const raan = orbit.raan0 + orbit.raanRate * t;
  const lonPeri = orbit.lonPeri0 + orbit.lonPeriRate * t;
  const L = orbit.l0 + orbit.lRate * t;
  const M = L - lonPeri;
  const mRate = orbit.lRate - orbit.lonPeriRate;

  // ケプラー方程式 M = E − e·sinE を解き、その両辺を陰関数微分して Ė を得る。
  const E = eccentricAnomalyFromMean(M, e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const eDot = orbit.eRate;
  const eccAnomRate = (mRate + eDot * sinE) / (1 - e * cosE); // Ė。ケプラー方程式の陰関数微分

  // 軌道面内座標 (x,y) = a(cosE−e, √(1−e²)sinE) とその時間微分から ν̇/ṙ を導く。
  const sqrt1me2 = Math.sqrt(1 - e * e);
  const x = a * (cosE - e);
  const y = a * sqrt1me2 * sinE;
  const xDot = orbit.aRate * (cosE - e) + a * (-sinE * eccAnomRate - eDot);
  const yDot = orbit.aRate * sqrt1me2 * sinE
    + a * ((-e * eDot / sqrt1me2) * sinE + sqrt1me2 * cosE * eccAnomRate);

  const r = Math.hypot(x, y);
  const nu = Math.atan2(y, x);
  const nuRate = (x * yDot - y * xDot) / (r * r);
  const rDot = (x * xDot + y * yDot) / r;

  // 昇交点からの緯度引数 u とその変化率は、真近点角と近点・昇交点の歳差の和。
  const argp = lonPeri - raan;
  const u = nu + argp;
  const uMean = L - raan;
  const uRate = nuRate + (orbit.lonPeriRate - orbit.raanRate);
  return { a, e, inc, raan, argp, nu, nuRate, rDot, u, uMean, uRate };
}

// 基準面座標で表したベクトルを ECI へ移す。
function toEci(orbit: KeplerOrbit, x: number, y: number, z: number): Vec3 {
  return qRotate(orbit.basisToEci, v3(x, y, z));
}

// 軌道面の法線(単位ベクトル、ECI)。基準面に対し inc 傾き、その昇交点が raanRate で歳差する
// ので向きは時刻とともに変わる。
function normalFromAngles(orbit: KeplerOrbit, a: OrbitAngles): Vec3 {
  return toEci(orbit, Math.sin(a.raan) * Math.sin(a.inc), -Math.cos(a.raan) * Math.sin(a.inc), Math.cos(a.inc));
}

// 昇交点から軌道面内に角 u だけ進んだ方向の単位ベクトル(ECI)。
function directionFromAngles(orbit: KeplerOrbit, a: OrbitAngles, u: number): Vec3 {
  const cosU = Math.cos(u);
  const sinU = Math.sin(u);
  const cosI = Math.cos(a.inc);
  return toEci(
    orbit,
    Math.cos(a.raan) * cosU - Math.sin(a.raan) * sinU * cosI,
    Math.sin(a.raan) * cosU + Math.cos(a.raan) * sinU * cosI,
    sinU * Math.sin(a.inc),
  );
}

// この軌道に固定した回転基準系(x̂ = 中心→自分、ẑ = 軌道面法線)。
// 姿勢は Rz(Ω)·Rx(inc)·Rz(u) を ECI へ移したもの。角速度は3-1-3オイラー角の合成則により
// 「基準面の極まわりの昇交点歳差」+「昇交点方向まわりの傾斜変化」+「軌道面法線まわりの公転」の和。
function rotationFromAngles(orbit: KeplerOrbit, a: OrbitAngles): FrameRotation {
  const q = qMul(orbit.basisToEci, qMul(
    qFromAxisAngle(BASIS_POLE, a.raan),
    qMul(qFromAxisAngle(BASIS_ORIGIN, a.inc), qFromAxisAngle(BASIS_POLE, a.u)),
  ));
  return { q, omega: angularVelocityFromAngles(orbit, a) };
}

// この軌道に固定した回転基準系の角速度(ECI)。
function angularVelocityFromAngles(orbit: KeplerOrbit, a: OrbitAngles): Vec3 {
  const node = toEci(orbit, Math.cos(a.raan), Math.sin(a.raan), 0);
  const basisPole = qRotate(orbit.basisToEci, BASIS_POLE);
  const normal = normalFromAngles(orbit, a);
  return addScaled(addScaled(scale(basisPole, orbit.raanRate), node, orbit.incRate), normal, a.uRate);
}

// 要素の元期を simZeroEt ぶん進めた軌道。永年変化はすべて時刻の一次式なので、各要素へ
// 「変化率 × オフセット」を加えるだけで移せる。
// **角は必ず畳む。** オフセットは 18,000 年規模になりうる — 畳まないと平均黄経が 1e5 rad まで
// 積み上がり、その ulp が以降すべての評価の丸めを支配して、地球軌道上でメートル規模の誤差になる。
export function keplerOrbitForSimZero(orbit: KeplerOrbit, simZeroEt: number): KeplerOrbit {
  const s = simZeroEt;
  return {
    ...orbit,
    a: orbit.a + orbit.aRate * s,
    e: orbit.e + orbit.eRate * s,
    inc: orbit.inc + orbit.incRate * s,
    raan0: wrapAngle(orbit.raan0 + orbit.raanRate * s),
    lonPeri0: wrapAngle(orbit.lonPeri0 + orbit.lonPeriRate * s),
    l0: wrapAngle(orbit.l0 + orbit.lRate * s),
  };
}

// 中心天体中心・ECI 軸での状態。軌道要素と平均黄経の変化率だけで決まる(lRate が平均運動そのもの)。
// 速度は動径変化 ṙ·r̂ と回転基準系の角速度による見かけの移動 omega×r の和で、後者が歳差ぶんを担う。
export function keplerOrbitState(orbit: KeplerOrbit, t: number): KinematicState<'primaryRel'> {
  const a = orbitAngles(orbit, t);
  const r = qRotate(qMul(orbit.basisToEci, Q_ZUP_TO_YUP), positionFromOrbitalElements(a.a, a.e, a.inc, a.raan, a.argp, a.nu));
  const omega = angularVelocityFromAngles(orbit, a);
  const v = addScaled(cross(omega, r), norm(r), a.rDot);
  return kinematicState<'primaryRel'>(t, r, v);
}

// この軌道の位置モデルの 2 階微分 −(n²a³)·rel/|rel|³。rel は中心天体からの相対位置。
// **重力定数は天体定義の μ ではなく軌道の n²a³ から取る** — 位置は要素と平均運動 n が決めて
// おり、独立に測られた μ と n²a³ は一致しないので(木星-イオで 0.83%、内側衛星ほど大きい)、
// μ を使うと加速度がその軌道の実際の運動と食い違う。距離ゼロの近傍は発散を避けて 0 を返す。
export function keplerOrbitAccel(orbit: KeplerOrbit, t: number, rel: Vec3): Vec3 {
  const d2 = lenSq(rel);
  if (d2 < 1) return v3();
  const a = orbit.a + orbit.aRate * t;
  const mu = orbit.lRate * orbit.lRate * a * a * a;
  return scale(rel, -mu / (d2 * Math.sqrt(d2)));
}

// この軌道に固定した回転基準系の t 時点の姿勢・角速度。
export function keplerOrbitRotation(orbit: KeplerOrbit, t: number): FrameRotation {
  return rotationFromAngles(orbit, orbitAngles(orbit, t));
}

// 軌道面の法線(単位ベクトル、ECI)。
export function keplerOrbitNormal(orbit: KeplerOrbit, t: number): Vec3 {
  return normalFromAngles(orbit, orbitAngles(orbit, t));
}

// 平均黄経が指す方向の単位ベクトル(ECI)。真近点角ではなく平均近点角で軌道面内の角を取るので、
// 中心差のぶんだけ実位置とはずれる。公転周期でちょうど一定角速度で回るため、同期回転する
// 天体の本初子午線が指す方向はこちらで表される。
export function keplerOrbitMeanDirection(orbit: KeplerOrbit, t: number): Vec3 {
  const a = orbitAngles(orbit, t);
  return directionFromAngles(orbit, a, a.uMean);
}


// 度・世紀単位で入力された惑星-衛星系重心の軌道要素を、KeplerOrbit のラジアン・秒単位へ変換する。
// 乗るのは惑星本体ではなく惑星と衛星の共通重心(地球は月に対し 1:81 と十分に軽くはなく、
// 重心のまわりを 4,673 km の振幅で回っている)。要素の永年変化は他惑星からの摂動に由来し、
// 世紀あたりの値で入力する。
export function planetOrbit(p: {
  a: number;
  e: number;
  incDeg: number;
  raanDeg: number;
  lonPeriDeg: number;
  l0Deg: number;
  lRateDegPerCentury: number;
  raanRateDegPerCentury: number;
  incRateDegPerCentury: number;
  lonPeriRateDegPerCentury: number;
  eRatePerCentury: number;
  aRatePerCenturyAu: number;
}): KeplerOrbit {
  return {
    basisToEci: ECLIPTIC_BASIS,
    a: p.a,
    aRate: (p.aRatePerCenturyAu * AU) / JULIAN_CENTURY,
    e: p.e,
    eRate: p.eRatePerCentury / JULIAN_CENTURY,
    inc: p.incDeg * DEG_TO_RAD,
    incRate: (p.incRateDegPerCentury * DEG_TO_RAD) / JULIAN_CENTURY,
    raan0: p.raanDeg * DEG_TO_RAD,
    raanRate: (p.raanRateDegPerCentury * DEG_TO_RAD) / JULIAN_CENTURY,
    lonPeri0: p.lonPeriDeg * DEG_TO_RAD,
    lonPeriRate: (p.lonPeriRateDegPerCentury * DEG_TO_RAD) / JULIAN_CENTURY,
    l0: p.l0Deg * DEG_TO_RAD,
    lRate: (p.lRateDegPerCentury * DEG_TO_RAD) / JULIAN_CENTURY,
  };
}

export interface PlanetAngles {
  readonly meanAnomaly: number; // [rad]
  readonly meanLongitude: number; // [rad]
  readonly meanAnomalyRate: number; // [rad/s]
  readonly meanLongitudeRate: number; // [rad/s]
}

// 惑星-衛星系重心の軌道が t 時点に与える平均近点角・平均黄経と、その変化率。
export function planetAngles(orbit: KeplerOrbit, t: number): PlanetAngles {
  const lonPeri = orbit.lonPeri0 + orbit.lonPeriRate * t;
  const meanLongitude = orbit.l0 + orbit.lRate * t;
  return {
    meanAnomaly: meanLongitude - lonPeri,
    meanLongitude,
    meanAnomalyRate: orbit.lRate - orbit.lonPeriRate,
    meanLongitudeRate: orbit.lRate,
  };
}
