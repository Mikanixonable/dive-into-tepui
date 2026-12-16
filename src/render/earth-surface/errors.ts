// 地表配信物のURL解決・HTTP要求・デコードで共有するエラー型とその判定。
export class EarthSurfaceDecodeError extends Error {
  // 地表配信物を解釈できない理由をErrorとして公開する。
  public constructor(message: string) {
    super(message);
    this.name = 'EarthSurfaceDecodeError';
  }
}

export class EarthSurfaceRequestError extends Error {
  // 要求失敗のメッセージと任意の原因をErrorへ保存する。
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'EarthSurfaceRequestError';
  }
}

export class EarthSurfaceHttpError extends EarthSurfaceRequestError {
  // HTTPステータスを保持した要求エラーを作る。
  public constructor(public readonly status: number) {
    super(`Earth surface HTTP ${status}`);
    this.name = 'EarthSurfaceHttpError';
  }
}

// 失敗を診断表示用の文字列へ正規化する。Error は message、それ以外は String 化する。
export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 中断を表す AbortError かどうか。
export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
