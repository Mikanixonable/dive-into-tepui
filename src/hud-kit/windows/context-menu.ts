// 画面座標に絶対配置する汎用コンテキストメニュー。開いた対象 T を保持し、項目クリック/
// 項目ショートカットで onSelect(act, target) を発火して閉じる。
// #hud の子として popup レイヤへ置くため、`#hud, #hud *` の margin/padding リセットに
// 勝てるよう全セレクタを `#hud` で始める。
import { placeOverlayAt } from '../layout';
import { shortcutKeyLabel } from '../dom-elements';
import { isCoarsePointer } from '../../input-devices/pointer-precision';
import { onViewportChange } from '../visual-viewport';
import type { OverlayHandle, OverlayManager } from '../overlay-manager';
import { injectOnce } from '../inject-style';
import { injectCommonUiStyle } from '../style/common-ui-style';
import { bindActivation, expandHitTarget, stopDragPropagation } from '../widgets/widget-base';

const STYLE = `
#hud .ctx-menu {
  position: fixed; display: none; min-width: 196px;
  pointer-events: auto; padding: var(--space-2);
  border-radius: var(--radius-window); overflow: hidden; font-size: var(--font-m);
  font-family: var(--font-family); user-select: none;
  -webkit-user-select: none;
}
#hud .ctx-menu-code {
  display: flex; align-items: baseline; gap: var(--space-2);
  padding: var(--space-2) var(--space-3) var(--space-3);
  color: var(--text-dim); font-size: var(--font-xxs); letter-spacing: var(--tracking-label);
  box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--text-dim) 22%, transparent);
}
#hud .ctx-menu-code > strong { color: var(--color-primary); letter-spacing: var(--tracking-code); }
#hud .ctx-menu-item {
  display: grid; grid-template-columns: 2.4em minmax(0, 1fr) auto;
  align-items: baseline; gap: var(--space-2);
  min-height: var(--hit-target-min); padding: var(--space-2) var(--space-3);
  color: var(--body); cursor: pointer; border: 0; border-radius: 0;
}
#hud .ctx-menu-item::before {
  content: attr(data-index); color: var(--text-dim); font-size: var(--font-xxs);
  font-variant-numeric: tabular-nums; letter-spacing: var(--tracking-label);
}
#hud .ctx-menu-item.w-hit { display: grid; }
#hud .ctx-menu-item:hover, #hud .ctx-menu-item:active {
  background: var(--glass-control-hover); color: var(--color-primary-hover);
}
#hud .ctx-menu-item.on {
  box-shadow: inset 2px 0 0 var(--color-primary); background: transparent; color: var(--color-primary);
}
#hud .ctx-menu-item-shortcut {
  color: var(--text-dim); font-size: var(--font-xxs); letter-spacing: var(--tracking-label);
}
#hud .ctx-menu-item:focus-visible { outline: 2px solid var(--color-focus); outline-offset: -2px; }
#hud .ctx-menu-header {
  padding: var(--space-4) var(--space-3) var(--space-3);
  border: 0; background: transparent; color: var(--text); font-weight: 600;
  box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--text-dim) 14%, transparent);
}
#hud .ctx-menu-header-sub {
  font-size: var(--font-s);
  opacity: 0.7;
  margin-top: var(--space-1);
  font-weight: normal;
}
`;

export interface MenuItem<A extends string = string> {
  type?: 'item' | 'header';
  label: string;
  act?: A;
  shortcut?: string;
  subLabel?: string;
  // 排他選択グループの現在値を示す強調フラグ。
  readonly selected?: boolean;
  // 選んでも開いたままにしたい排他選択グループの項目に立てるフラグ。選択肢を見比べながら
  // 切り替え直せるようにする。
  readonly keepOpen?: boolean;
}

// メニューの操作の受け口。組み立て時に渡す。
export interface ContextMenuCallbacks<T, A extends string = string> {
  // 項目が選ばれたときに、項目の act と開いた対象を渡して呼ばれる。
  readonly onSelect: (act: A, target: T) => void;
  // 開いていたメニューが閉じたときに呼ばれる。
  readonly onClose?: () => void;
}

export class ContextMenu<T, A extends string = string> implements OverlayHandle {
  private static nextId = 0;
  private readonly overlayId: string;
  private readonly el: HTMLDivElement;
  // 開いているメニューの対象。閉じると破棄されるので、選択結果は必ず開いた対象へ届く。
  private target: T | null = null;
  // 開いた時点の項目。ショートカットの一致判定はここを走査する。
  private items: readonly MenuItem<A>[] = [];
  private requestedX = 0;
  private requestedY = 0;
  private previouslyFocused: HTMLElement | null = null;
  private disposed = false;
  private readonly unsubscribeViewport: () => void;

  // メニュー要素を組み立て、overlayManager へ登録する。要素は open されるまで DOM へ挿さず、
  // overlayManager が popup の層へ置く。
  public constructor(
    private readonly overlayManager: OverlayManager,
    private readonly callbacks: ContextMenuCallbacks<T, A>,
  ) {
    this.overlayId = `ctx-menu-${ContextMenu.nextId++}`;
    injectCommonUiStyle();
    injectOnce('ctx-menu', STYLE);
    this.el = document.createElement('div');
    this.el.className = 'ctx-menu ui-surface-focus';
    this.el.setAttribute('role', 'menu');
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.el.addEventListener('keydown', (event) => this.handleMenuNavigation(event));
    // ビューポートが変わるたびに、開いていれば位置を求め直す。
    this.unsubscribeViewport = onViewportChange(() => {
      if (this.target !== null) this.positionWithinViewport();
    });
  }

  // OverlayHandle 実装。target がメニュー要素の内部かどうかを返す。
  public contains(target: Node): boolean {
    return this.el.contains(target);
  }

  // OverlayHandle 実装。ショートカットコードに一致する項目があれば、クリックと同じ経路
  // (close→onSelect)で選択したことにする。
  public handleShortcut(code: string): boolean {
    if (this.target === null) return false;
    for (const it of this.items) {
      if (it.shortcut !== code) continue;
      const t = this.target;
      this.close();
      if (t !== null && it.act !== undefined) this.callbacks.onSelect(it.act, t);
      return true;
    }
    return false;
  }

  // target を対象として items を描画し、指定した画面座標に開く。項目クリックで
  // onSelect(act, target) を発火して閉じる。
  public open(clientX: number, clientY: number, target: T, items: readonly MenuItem<A>[]): void {
    this.previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.target = target;
    this.items = items;
    this.requestedX = clientX;
    this.requestedY = clientY;
    // 項目 DOM を組み立てる。ラベルには改名可能な名前が流れうるので textContent で入れる。
    this.el.replaceChildren();
    const code = document.createElement('div');
    code.className = 'ctx-menu-code';
    code.innerHTML = '<strong>ACT</strong><span>COMMAND INDEX</span>';
    this.el.appendChild(code);
    let itemIndex = 1;
    for (const it of items) {
      if (it.type === 'header') {
        const header = document.createElement('div');
        header.className = 'ctx-menu-header';
        header.setAttribute('role', 'presentation');
        const main = document.createElement('div');
        main.textContent = it.label;
        header.appendChild(main);
        if (it.subLabel) {
          const sub = document.createElement('div');
          sub.className = 'ctx-menu-header-sub';
          sub.textContent = it.subLabel;
          header.appendChild(sub);
        }
        this.el.appendChild(header);
        continue;
      }
      const item = document.createElement('div');
      item.className = 'ctx-menu-item ui-selectable w-hit';
      item.dataset['index'] = String(itemIndex++).padStart(2, '0');
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      item.classList.toggle('on', it.selected === true);
      const label = document.createElement('span');
      label.textContent = it.label;
      item.appendChild(label);
      if (it.shortcut) {
        const shortcut = document.createElement('span');
        shortcut.className = 'ctx-menu-item-shortcut';
        shortcut.textContent = shortcutKeyLabel(it.shortcut, isCoarsePointer());
        item.appendChild(shortcut);
      }
      stopDragPropagation(item);
      expandHitTarget(item);
      // クリックされた項目の act を、開いた時点の対象とともに通知して閉じる
      bindActivation(item, () => {
        const t = this.target;
        this.close();
        if (t !== null && it.act !== undefined) this.callbacks.onSelect(it.act, t);
      });
      item.addEventListener('focus', () => this.setRovingItem(item));
      this.el.appendChild(item);
    }
    this.el.style.display = 'block';
    // 先に登録して要素を DOM へ置いてから、実寸を測って位置を決める。
    this.overlayManager.open(this.overlayId, this.el, this, {
      kind: 'popup', closeOnEscape: true, closeOnOutsideClick: true, gatesInput: false,
    });
    this.positionWithinViewport();
    const firstItem = this.el.querySelector<HTMLElement>('.ctx-menu-item');
    if (firstItem) {
      this.setRovingItem(firstItem);
      firstItem.focus({ preventScroll: true });
    }
  }

  // 矢印キー・Home/End で項目間のフォーカスを移し、Tab では閉じる。
  private handleMenuNavigation(event: KeyboardEvent): void {
    if (event.key === 'Tab') {
      this.close();
      return;
    }
    // 現在フォーカス中の項目を基準に、押されたキーに応じた移動先を求める。
    const menuItems = Array.from(this.el.querySelectorAll<HTMLElement>('.ctx-menu-item'));
    if (menuItems.length === 0) return;
    const currentIndex = Math.max(0, menuItems.indexOf(document.activeElement as HTMLElement));
    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % menuItems.length;
    if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + menuItems.length) % menuItems.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = menuItems.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    // 求めた移動先へフォーカスを移す。
    const nextItem = menuItems[nextIndex]!;
    this.setRovingItem(nextItem);
    nextItem.focus({ preventScroll: true });
  }

  // フォーカス対象の項目だけ tabIndex 0 にし、それ以外を -1 にする(roving tabindex)。
  private setRovingItem(activeItem: HTMLElement): void {
    for (const item of Array.from(this.el.querySelectorAll<HTMLElement>('.ctx-menu-item'))) {
      item.tabIndex = item === activeItem ? 0 : -1;
    }
  }

  // 要求座標を基準に、ビューポート内へ収まるようメニューの位置を決める。
  private positionWithinViewport(): void {
    placeOverlayAt(this.el, { x: this.requestedX, y: this.requestedY });
  }

  // メニューを閉じ、保持中の対象を破棄する。
  public close(): void {
    const wasOpen = this.target !== null;
    this.el.style.display = 'none';
    this.target = null;
    this.items = [];
    this.overlayManager.close(this.overlayId);
    const focusTarget = this.previouslyFocused;
    this.previouslyFocused = null;
    if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
    if (wasOpen) this.callbacks.onClose?.();
  }

  // 開いていれば閉じ、要素とビューポート変化の購読を取り除く。以後このインスタンスは使えない。
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    this.unsubscribeViewport();
    this.el.remove();
  }
}
