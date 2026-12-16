// DOM 行の長押しを右クリック相当へ結実させる共通ヘルパー。キャンバス側の長押し
// (input/LongPressDetector)と判定時間・静止条件を共有し、行の contextmenu と同じ
// コールバックを同じ座標で呼ぶ。マウスでは判定を始めず、見た目も挙動も変えない。
import { CLICK_MOVE_THRESHOLD } from '../../input-devices/input';
import { LongPressDetector } from '../../input-devices/long-press-detector';

// DomLongPress が要素に求める面。HTMLElement 全体ではなく、使う口だけを受ける。
export interface LongPressTarget {
  readonly isConnected: boolean;
  readonly classList: Pick<DOMTokenList, 'add' | 'remove' | 'toggle'>;
  addEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener, options?: boolean | EventListenerOptions): void;
  setPointerCapture(pointerId: number): void;
}

export class DomLongPress {
  private readonly detector: LongPressDetector;
  private activePointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  // 長押しが発火してから次の pointerdown までの間、後続の click/dblclick と
  // ブラウザ合成の contextmenu を抑止する。
  private fired = false;
  private suppressClick = false;

  // element: 長押しを付ける行要素。onLongPress: contextmenu と同じ引数で呼ぶ。
  public constructor(
    private readonly element: LongPressTarget,
    private readonly onLongPress: (clientX: number, clientY: number) => void,
  ) {
    this.detector = new LongPressDetector(
      (point) => {
        // 一覧の組み直しで行が DOM から外れていたら、古い行の長押しは開かない。
        if (!this.element.isConnected) return;
        this.fired = true;
        this.suppressClick = true;
        this.onLongPress(point.x, point.y);
      },
      (point) => {
        // 判定中の視覚フィードバックは、既存の押下状態の語彙に載せる。
        this.element.classList.toggle('pressed', point !== null);
      },
    );
    element.addEventListener('pointerdown', this.handlePointerDown);
    element.addEventListener('pointermove', this.handlePointerMove);
    element.addEventListener('pointerup', this.handlePointerUp);
    element.addEventListener('pointercancel', this.handlePointerUp);
    element.addEventListener('click', this.handleClick, true);
    element.addEventListener('dblclick', this.handleClick, true);
  }

  // 長押しが発火済みか。ブラウザ合成の contextmenu が発火の前後に届いたとき、行側の
  // contextmenu ハンドラが二重に開かないよう見る。次の pointerdown で戻る。
  public hasFired(): boolean {
    return this.fired;
  }

  // 進行中の長押し判定を止める。ブラウザ合成の contextmenu が判定より先に届いたとき、
  // 行側の contextmenu ハンドラが呼ぶ。
  public cancel(): void {
    this.detector.cancel();
    this.activePointerId = null;
  }

  // 付けたリスナーと判定を外す。行が DOM から外れるときに呼ぶ。
  public dispose(): void {
    this.detector.cancel();
    this.activePointerId = null;
    this.element.classList.remove('pressed');
    this.element.removeEventListener('pointerdown', this.handlePointerDown);
    this.element.removeEventListener('pointermove', this.handlePointerMove);
    this.element.removeEventListener('pointerup', this.handlePointerUp);
    this.element.removeEventListener('pointercancel', this.handlePointerUp);
    this.element.removeEventListener('click', this.handleClick, true);
    this.element.removeEventListener('dblclick', this.handleClick, true);
  }

  // pointerdown/move/up/cancel に届くのは PointerEvent であることが DOM の配送で
  // 保証されているので、Event からの絞り込みはここで行う。
  private readonly handlePointerDown = (e: Event): void => {
    // 新しい押下が始まれば、前の長押しの抑止は要らない。
    this.fired = false;
    this.suppressClick = false;
    const pointer = e as PointerEvent;
    if (pointer.pointerType !== 'touch') return;
    this.activePointerId = pointer.pointerId;
    this.startX = pointer.clientX;
    this.startY = pointer.clientY;
    this.element.setPointerCapture(pointer.pointerId);
    this.detector.start(pointer.pointerId, { x: pointer.clientX, y: pointer.clientY });
  };

  private readonly handlePointerMove = (e: Event): void => {
    const pointer = e as PointerEvent;
    if (pointer.pointerId !== this.activePointerId) return;
    // 指が動き始めたら長押しは成立させない。キャンバス側と同じ移動閾値で見る。
    if (Math.hypot(pointer.clientX - this.startX, pointer.clientY - this.startY) >= CLICK_MOVE_THRESHOLD) {
      this.detector.cancel();
      this.activePointerId = null;
    }
  };

  private readonly handlePointerUp = (e: Event): void => {
    const pointer = e as PointerEvent;
    if (pointer.pointerId !== this.activePointerId) return;
    this.detector.cancel();
    this.activePointerId = null;
  };

  // 長押しの発火で指を離したとき、ブラウザが合成する click/dblclick を止める。
  // 行本体や子(開閉トグル)の click が、プロパティを開いた直後に余計に走らないため。
  private readonly handleClick = (e: Event): void => {
    if (!this.suppressClick) return;
    e.preventDefault();
    e.stopPropagation();
  };
}
