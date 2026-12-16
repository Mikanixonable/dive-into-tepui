// 数値色の文字列化。

// 0xRRGGBB の数値を '#rrggbb' の文字列にする。範囲外の値は丸め込まない。
export function hexColorString(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}
