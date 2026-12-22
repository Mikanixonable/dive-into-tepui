// 軌道ガイドタブ「基本」群のうち、CR3BP の族を持たない地球専用の参照軌道(太陽同期準回帰・
// ドーンダスク・モルニヤ・ツンドラ)の軌道要素を組む。いずれも中心天体の重心を原点とした
// OrbitalElements を生成する。中心天体の重力パラメータや扁平度は引数の天体定義から取得する。
import {
  meanMotionFromSemiMajor, orbitalElementsFromClassical, type OrbitalElements, semiMajorFromMeanMotion,
  semiMajorFromPeriod,
} from './elements';
import { RAD_TO_DEG, TWO_PI, acosClamped } from '../math/angle';
import { SECONDS_PER_DAY } from './time';
import type { CelestialBody } from './celestial-body';

// 太陽に対する昇交点の歳差が一致すべき角速度の基準となる回帰年 [s]。
const TROPICAL_YEAR_SEC = 365.2422 * SECONDS_PER_DAY;

// 臨界傾斜角(近地点引数の長期摂動が止まる傾斜角、cos²i = 1/5) [deg]。モルニヤ・ツンドラ軌道が使う。
const CRITICAL_INCLINATION_DEG = acosClamped(1 / Math.sqrt(5)) * RAD_TO_DEG;
const J2_MEAN_MOTION_ITERATIONS = 6;

// 円軌道の接触軌道要素で、ケプラー平均運動 nK と J2 の一次平均運動 nbar を結ぶ係数。
// 一次の永年摂動だけを参照軌道へ反映し、実際の物体の積分(J2加速度を直接適用)とは分ける。
function j2MeanMotionFactor(j2: number, refRadius: number, a: number, cosInc: number): number {
  return 1 + 0.75 * j2 * (refRadius / a) ** 2 * (3 * cosInc * cosInc - 1);
}

// 回帰日数 repeatDays の間に revsPerRepeat 回(いずれも正の整数)中心天体を周回し、かつ昇交点が
// 太陽と同じ角速度で歳差する円軌道の高度・傾斜角を算出する。raanOffsetDeg は昇交点の初期位置
// (太陽方向を基準にした角度)。両条件を同時に満たす実数の傾斜角が存在しなければ null。
// 昇交点の歳差は扁平が生むので、2次重力場を持たない天体では解が存在しない。
function sunSynchronousElements(
  repeatDays: number, revsPerRepeat: number, raanOffsetDeg: number, planet: CelestialBody, planetPivot: number,
): OrbitalElements | null {
  const degree2 = planet.degree2At(planetPivot);
  if (degree2 === null) return null;
  const requestedMeanMotion = (revsPerRepeat * TWO_PI) / (repeatDays * SECONDS_PER_DAY);
  const sunRate = TWO_PI / TROPICAL_YEAR_SEC;
  let a = semiMajorFromMeanMotion(requestedMeanMotion, planet.def.mu);
  let cosInc: number;
  for (let i = 0; i < J2_MEAN_MOTION_ITERATIONS; i++) {
    const keplerMeanMotion = meanMotionFromSemiMajor(a, planet.def.mu);
    const precessionPerRad = -1.5 * keplerMeanMotion * degree2.j2 * (degree2.refRadius / a) ** 2;
    cosInc = sunRate / precessionPerRad;
    if (!(cosInc >= -1 && cosInc <= 1)) return null;
    const correctedMeanMotion = requestedMeanMotion
      / j2MeanMotionFactor(degree2.j2, degree2.refRadius, a, cosInc);
    a = semiMajorFromMeanMotion(correctedMeanMotion, planet.def.mu);
  }
  const finalKeplerMeanMotion = meanMotionFromSemiMajor(a, planet.def.mu);
  const finalPrecessionPerRad = -1.5 * finalKeplerMeanMotion * degree2.j2 * (degree2.refRadius / a) ** 2;
  cosInc = sunRate / finalPrecessionPerRad;
  if (!(cosInc >= -1 && cosInc <= 1)) return null;
  if (a <= planet.def.radius) return null; // 解の高度が地表以下(中心天体に埋まる非物理的な解)。
  const incDeg = acosClamped(cosInc) * RAD_TO_DEG;
  return orbitalElementsFromClassical(
    a, 0, incDeg, raanOffsetDeg, 0, planet, planet.stateAt(planetPivot));
}

// sunSynchronousElements が null を返す2つの境界(cosInc=-1・a=天体半径)を、それぞれ平均運動 n
// について解析的に導出した閉形式から求めた「1日あたり周回数」の範囲。repeatDays・revsPerRepeat 個々の値では
// なく、その比だけで決まる。HUD がスライダーの有効域を示すのに使う。j2 は equatorRadius を基準
// 半径とする2次帯球調和係数。
export function sunSyncRevsPerDayRange(
  mu: number, equatorRadius: number, j2: number,
): { readonly min: number; readonly max: number } {
  const sunRate = TWO_PI / TROPICAL_YEAR_SEC;
  // cosInc = -1(太陽同期条件の下限)。
  const nKeplerMin = ((sunRate * mu ** (2 / 3)) / (1.5 * j2 * equatorRadius ** 2)) ** (3 / 7);
  const aMin = semiMajorFromMeanMotion(nKeplerMin, mu);
  const nMin = nKeplerMin * j2MeanMotionFactor(j2, equatorRadius, aMin, -1);
  // a = equatorRadius(解の高度が地表に一致する上限)。
  const keplerNMax = Math.sqrt(mu / equatorRadius ** 3);
  const cosAtSurface = sunRate / (-1.5 * keplerNMax * j2);
  const nMax = keplerNMax * j2MeanMotionFactor(j2, equatorRadius, equatorRadius, cosAtSurface);
  const revPerDay = (n: number) => (n * SECONDS_PER_DAY) / TWO_PI;
  return { min: revPerDay(nMin), max: revPerDay(nMax) };
}

// 太陽同期準回帰軌道。昇交点の絶対位置はガイド線の形に影響しないので 0° に固定する。
export function sunSyncRepeatGroundTrackElements(
  repeatDays: number, revsPerRepeat: number, planet: CelestialBody, planetPivot: number,
): OrbitalElements | null {
  return sunSynchronousElements(repeatDays, revsPerRepeat, 0, planet, planetPivot);
}

export type LocalTime = 'dawn' | 'dusk';

// ドーンダスク軌道。昇交点の地方太陽時を朝(6時)・夕(18時)に置く太陽同期軌道。sunRaanDeg は
// その瞬間の太陽方向の昇交点赤経 [deg]。
export function dawnDuskElements(
  repeatDays: number, revsPerRepeat: number, localTime: LocalTime, sunRaanDeg: number,
  planet: CelestialBody, planetPivot: number,
): OrbitalElements | null {
  return sunSynchronousElements(
    repeatDays, revsPerRepeat, sunRaanDeg + (localTime === 'dawn' ? -90 : 90), planet, planetPivot);
}

// 傾斜角・近地点引数を臨界値(63.4°・270°)に固定し、周期 period から長半径を、近地点高度から
// 離心率を求める。モルニヤ・ツンドラ軌道はこの周期だけが異なる。
function criticalInclinationElements(
  perigeeAltitude: number, raanDeg: number, period: number, planet: CelestialBody, planetPivot: number,
): OrbitalElements {
  const a = semiMajorFromPeriod(period, planet.def.mu);
  const e = 1 - (planet.def.radius + perigeeAltitude) / a;
  return orbitalElementsFromClassical(
    a, e, CRITICAL_INCLINATION_DEG, raanDeg, 270, planet, planet.stateAt(planetPivot));
}

// モルニヤ軌道: 周期は中心天体の自転周期 spinPeriod [s] の半分(1自転に2周)。
export function molniyaElements(
  perigeeAltitude: number, raanDeg: number, planet: CelestialBody, planetPivot: number, spinPeriod: number,
): OrbitalElements {
  return criticalInclinationElements(perigeeAltitude, raanDeg, spinPeriod / 2, planet, planetPivot);
}

// ツンドラ軌道: 周期は中心天体の自転周期 spinPeriod [s](1自転に1周)。
export function tundraElements(
  perigeeAltitude: number, raanDeg: number, planet: CelestialBody, planetPivot: number, spinPeriod: number,
): OrbitalElements {
  return criticalInclinationElements(perigeeAltitude, raanDeg, spinPeriod, planet, planetPivot);
}
