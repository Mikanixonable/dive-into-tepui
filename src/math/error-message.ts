// 未知の失敗値を表示用の文字列へ正規化する。

// Error は message、それ以外は String 化する。
export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Error は message、それ以外は呼び出し側の代替文言を返す。
export function errorMessageOr(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
