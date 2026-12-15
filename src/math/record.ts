// 未知の値が、キーで引けるオブジェクト(レコード)かどうか。

// value が null でない非配列オブジェクトか。配列・関数・プリミティブは除く。
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
