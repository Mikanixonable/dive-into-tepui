// 関連物体を折りたたみ一覧で表示し、選択操作をコールバックへ返す。
import { COLLAPSE_COLLAPSED_GLYPH, COLLAPSE_EXPANDED_GLYPH, DomLongPress } from '../widgets';
import { bindActivation, bindKeyboardActivation, expandHitTarget, stopDragPropagation } from '../widgets/widget-base';
import type { ReclampingWindow } from './draggable-window';
import type { PropertyWindowRelatedItem } from './property-window-content';

export class PropertyWindowRelatedItems {
  public readonly element: HTMLDivElement;
  private listEl: HTMLDivElement | null = null;
  private titleEl: HTMLDivElement | null = null;
  private titleLabelEl: HTMLSpanElement | null = null;
  private expanded = false;
  private items: readonly PropertyWindowRelatedItem[] = [];
  private title = '';
  private lastItemsKey = '';

  // 一覧を差し込む要素を用意する。win は自分が開閉した際のはみ出し補正にだけ使う。
  public constructor(private readonly win: ReclampingWindow) {
    this.element = document.createElement('div');
    this.element.className = 'prop-window-related';
  }

  // 対象に関連する物体の集合が変わったときだけ DOM を組み直す。空集合になったら自身を
  // DOM から取り外し、再び非空になったタイミングで再挿入できる状態に再構築する。
  public sync(items: readonly PropertyWindowRelatedItem[], title: string): void {
    const key = `${title}|${items.map((it) => `${it.id} ${it.label}`).join('|')}`;
    if (key === this.lastItemsKey) return;
    this.lastItemsKey = key;
    this.element.innerHTML = '';
    this.items = items;
    this.title = title;
    if (items.length === 0) {
      this.element.remove();
      this.listEl = null;
      this.titleEl = null;
      this.titleLabelEl = null;
      return;
    }

    // 折りたたみ見出し。クリック/Enter/Space のいずれでも開閉を切り替える。
    const titleEl = document.createElement('div');
    titleEl.className = 'prop-window-related-title ui-selectable editorial-divider';
    titleEl.setAttribute('role', 'button');
    titleEl.tabIndex = 0;
    titleEl.setAttribute('aria-expanded', String(this.expanded));
    const titleLabel = document.createElement('span');
    titleLabel.className = 'w-hit';
    expandHitTarget(titleLabel);
    titleEl.appendChild(titleLabel);
    stopDragPropagation(titleEl);
    bindActivation(titleEl, () => {
      this.setExpanded(!this.expanded);
    });
    this.element.appendChild(titleEl);

    // 一覧本体。ダブルクリック/右クリックは引数で渡されたコールバックへ委譲する。
    const list = document.createElement('div');
    list.className = 'prop-window-related-list';
    let index = 1;
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'prop-window-related-item ui-selectable editorial-index-row';
      row.dataset['index'] = String(index++).padStart(2, '0');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      const rowLabel = document.createElement('span');
      rowLabel.className = 'w-hit';
      rowLabel.textContent = it.label;
      expandHitTarget(rowLabel);
      row.appendChild(rowLabel);
      row.title = 'ダブルクリック: フォーカス · 右クリック: プロパティ';
      stopDragPropagation(row);
      // タッチの長押しは右クリック相当で同じプロパティを開く。ブラウザが合成する
      // contextmenu との二重開きは、発火の前後どちらで届いてもここで防ぐ。
      const longPress = new DomLongPress(row, (x, y) => {
        it.onContextMenu(x, y);
      });
      row.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        it.onFocus();
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (longPress.hasFired()) return;
        longPress.cancel();
        it.onContextMenu(e.clientX, e.clientY);
      });
      // 活性化はダブルクリックと右クリックに分かれているので、click ではなく
      // Enter/Space の打鍵だけをフォーカスへ配線する。
      bindKeyboardActivation(row, () => it.onFocus());
      list.appendChild(row);
    }
    this.element.appendChild(list);
    this.listEl = list;
    this.titleEl = titleEl;
    this.titleLabelEl = titleLabel;
    this.syncToggleLabel();
    this.setExpanded(this.expanded, false);
  }

  // 折りたたみ見出しの文字列を、開閉状態と件数へ合わせて書き換える。
  private syncToggleLabel(): void {
    if (!this.titleEl || !this.titleLabelEl) return;
    this.titleLabelEl.textContent =
      `${this.expanded ? COLLAPSE_EXPANDED_GLYPH : COLLAPSE_COLLAPSED_GLYPH} ${this.title.toUpperCase()} / ${this.items.length}`;
    this.titleEl.setAttribute('aria-expanded', String(this.expanded));
  }

  // 一覧の開閉状態を切り替え、一覧の表示と見出し文字列へ反映する。
  private setExpanded(expanded: boolean, reclamp = true): void {
    this.expanded = expanded;
    if (this.listEl) this.listEl.style.display = expanded ? 'grid' : 'none';
    this.syncToggleLabel();
    if (reclamp) this.reclamp();
  }

  // 本文の変化でウィンドウの高さが伸びたときに、画面外へのはみ出しだけ戻す。
  private reclamp(): void {
    this.win.reclamp();
  }
}
