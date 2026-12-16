// 角度の単位換算と、角度 [rad] の区間への畳み込み。

// [deg] から [rad] への換算係数。
export const DEG_TO_RAD = Math.PI / 180;

// [rad] から [deg] への換算係数。
export const RAD_TO_DEG = 180 / Math.PI;

// 位相角 [rad] を [0, 2π) へ畳む。
export function wrapAngle(angle: number): number {
  const turns = angle / (2 * Math.PI);
  return (turns - Math.floor(turns)) * 2 * Math.PI;
}

// 角度 [rad] を [-π, π) へ畳む。角度差が ±π を跨いでも向きが反転しない。
export function wrapAnglePi(angle: number): number {
  return angle - Math.round(angle / (2 * Math.PI)) * 2 * Math.PI;
}
