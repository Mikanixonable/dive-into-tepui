// スカラー値の丸め込みと線形補間。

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

// a から b へ t の割合で線形補間する。t は丸め込まない(範囲外は外挿)。NaN はそのまま伝播する。
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
