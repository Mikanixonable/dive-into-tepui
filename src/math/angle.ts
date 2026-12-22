// 角度の単位換算、角度 [rad] の区間への畳み込み、定義域へ丸め込んだ逆三角関数。
import { clamp } from './scalar';

// [deg] から [rad] への換算係数。
export const DEG_TO_RAD = Math.PI / 180;

// [rad] から [deg] への換算係数。
export const RAD_TO_DEG = 180 / Math.PI;

// 1周の角度 [rad]。
export const TWO_PI = 2 * Math.PI;

// 黄金角 [rad]。標本を円盤へ均等に散らすときの回転刻み。
export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

// 位相角 [rad] を [0, 2π) へ畳む。
export function wrapAngle(angle: number): number {
  const turns = angle / (2 * Math.PI);
  return (turns - Math.floor(turns)) * 2 * Math.PI;
}

// 角度 [rad] を [-π, π) へ畳む。角度差が ±π を跨いでも向きが反転しない。
export function wrapAnglePi(angle: number): number {
  return angle - Math.round(angle / (2 * Math.PI)) * 2 * Math.PI;
}

// cos 値から角度 [rad] を返す。±1 をわずかに超えた入力は端点へ寄せる。NaN はそのまま伝播する。
export function acosClamped(cosValue: number): number {
  return Math.acos(clamp(cosValue, -1, 1));
}

// sin 値から角度 [rad] を返す。±1 をわずかに超えた入力は端点へ寄せる。NaN はそのまま伝播する。
export function asinClamped(sinValue: number): number {
  return Math.asin(clamp(sinValue, -1, 1));
}
