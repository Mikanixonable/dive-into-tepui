// 要素の大きさの変化を ResizeObserver で購読し、応答を次のフレームへ寄せて呼ぶ口。
//
// 通知の中で配置を書き換え、その書き換えが観測中の要素の大きさを同じ配信の中で変えると、
// 変わった側の通知が届かず、ブラウザが "ResizeObserver loop completed with undelivered
// notifications" を報告する。応答をフレームの頭へ寄せると、大きさの変化はそのフレームの
// 配信へまとめて届く。

// targets の大きさが変わるたび、次フレームで sync を1回呼ぶ購読を始める。1フレームに
// 届いた複数の変化は1回の呼び出しへまとまる。ResizeObserver の無い環境では購読せず
// null を返す。購読を終えるときは戻り値の disconnect を呼ぶ。
export function observeResizes(targets: readonly HTMLElement[], sync: () => void): ResizeObserver | null {
  if (typeof ResizeObserver === 'undefined') return null;
  let scheduled = false;
  const observer = new ResizeObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  });
  for (const target of targets) observer.observe(target);
  return observer;
}
