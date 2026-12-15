// スカラー値の区間への丸め込み。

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
