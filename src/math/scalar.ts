// スカラー値の丸め込み・剰余と補間。

// value を [lo, hi] へ丸め込む。NaN はそのまま伝播する。
export function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

// value を [lo, hi] へ丸め込む。有限でない value(NaN・±Infinity)は lo になる。
export function clampFinite(value: number, lo: number, hi: number): number {
  return Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : lo;
}

// value を [0, 1] へ丸め込む。NaN はそのまま伝播する。
export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// value を divisor で割った剰余を [0, divisor) へ畳む(divisor は正)。NaN はそのまま伝播する。
export function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

// a から b へ t の割合で線形補間する。t は丸め込まない(範囲外は外挿)。NaN はそのまま伝播する。
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// value が edge0 で 0、edge1 で 1 になる滑らかな階段関数(3次 Hermite)。区間外は端点へ
// 丸め込む。edge0 と edge1 の大小は問わない。NaN はそのまま伝播する。
export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
