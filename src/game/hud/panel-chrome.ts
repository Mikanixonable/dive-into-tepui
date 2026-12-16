// 見出し(記号・題名・補足・開閉)+本文の共通パネル外枠と、折りたたみトグルの配線役。
import {
  COLLAPSE_COLLAPSED_GLYPH,
  COLLAPSE_EXPANDED_GLYPH,
  buildCollapseToggle,
  syncCollapseToggle,
  type CollapseToggleLabels,
} from '../../hud-kit/widgets';
import type { PanelCollapsedState } from '../view/view-preferences';
import type { SettingValue } from '../../settings/setting-value';
import type { ViewMode } from '../view/view-mode';

// 一度も操作されていないときの畳み状態。ビューや画面幅で変えるなら関数で渡す。
type PanelDefaultCollapsed = boolean | ((view: ViewMode) => boolean);

// 折りたたみトグルの置き場。並列な2モードは両方を有標にする(CODING-RULE 2.1)。
export type PanelChromeCollapseMode =
  // 見出しの中にトグルを置き、畳むと本文だけ隠れる(既定)。
  | { readonly kind: 'inline' }
  // 殻の外にトグルを置き、畳むと見出し・本文とも隠れてトグルのみ残る。トグルは
  // toggleRoot の子として組む。toggleId / toggleClassName を渡さなければ
  // `${id}-collapse` / `panel-chrome-collapse` を使う。
  | {
      readonly kind: 'external';
      readonly toggleRoot: HTMLElement;
      readonly toggleId?: string;
      readonly toggleClassName?: string;
    };

// PanelChrome の追加の口。既存の呼び出しは付けなくてよい。
export interface PanelChromeOptions {
  // 折りたたみトグルの置き場。無ければ inline。
  readonly collapseMode?: PanelChromeCollapseMode;
  // 折りたたみトグルの字形・読み上げ名。無ければ題名から作る。
  readonly collapseLabels?: CollapseToggleLabels;
}

// 折りたたみトグル1つぶんの配線内容。
interface PanelCollapseWiring {
  readonly toggleRoot: HTMLElement;
  readonly toggleId: string;
  readonly toggleClassName: string;
  readonly target: HTMLElement;
  readonly labels: CollapseToggleLabels;
  readonly storageId: string;
  readonly defaultCollapsed?: PanelDefaultCollapsed;
  readonly extraHitEls?: readonly HTMLElement[];
}

// 折りたたみトグルの配線役。畳み状態はビューごとに分かれるので、いま表に出ているビューを
// sync で受ける。
export class PanelCollapse {
  // 配線済みトグルの当て直し。
  private readonly appliers = new Set<() => void>();
  // 直近に当てたビュー。DOM を当て直す差分の鍵。
  private view: ViewMode = 'combat';

  // state は保存されている畳み状態、onChange は畳み状態を書き換えるときに呼ぶ口。
  public constructor(
    private readonly state: SettingValue<PanelCollapsedState>,
    private readonly onChange: (state: PanelCollapsedState) => void,
  ) {}

  // 表に出ているビューを受け、切り替わっていれば配線済みのトグルへ保存値を当て直す。
  public sync(view: ViewMode): void {
    if (this.view === view) return;
    this.view = view;
    for (const apply of this.appliers) apply();
  }

  // id の保存済み折りたたみ状態。一度も操作されていなければ undefined。
  public collapsed(id: string): boolean | null {
    return this.state.current[this.view][id] ?? null;
  }

  // id の折りたたみ状態を、いま表に出ているビューの分として書き換える。
  public setCollapsed(id: string, collapsed: boolean): void {
    const current = this.state.current;
    this.onChange({ ...current, [this.view]: { ...current[this.view], [id]: collapsed } });
  }

  // 折りたたみトグルの配線一式(生成・保存状態の復元・ビュー切替への追随・クリック時の保存)を
  // 1回で行う。defaultCollapsed に関数を渡すと、ビューが切り替わるたびに現在のビューで再評価する。
  // 戻り値はビュー切替への追随をやめる解除関数。
  public wire(params: PanelCollapseWiring): () => void {
    const {
      toggleRoot, toggleId, toggleClassName, target, labels, storageId,
      defaultCollapsed = false, extraHitEls = [],
    } = params;
    const toggle = buildCollapseToggle(
      toggleRoot, toggleId, toggleClassName, target, labels, extraHitEls,
      (collapsed) => this.setCollapsed(storageId, collapsed),
    );
    // 現在ビューの保存値、無ければ既定値を畳み状態として当て直す。
    const apply = (): void => {
      const fallback = typeof defaultCollapsed === 'function' ? defaultCollapsed(this.view) : defaultCollapsed;
      target.classList.toggle('collapsed', this.collapsed(storageId) ?? fallback);
      syncCollapseToggle(toggle, target, labels);
    };
    apply();
    this.appliers.add(apply);
    return () => this.appliers.delete(apply);
  }
}

export class PanelChrome {
  public readonly el: HTMLElement;
  public readonly titleEl: HTMLHeadingElement;
  public readonly body: HTMLElement;
  // 見出しの補足と、畳んだときの要約。setMeta / setSummary で書く。
  private readonly metaEl: HTMLElement;
  private readonly summaryEl: HTMLElement;
  // 折りたたみ配線の購読解除。dispose で呼ぶ。
  private readonly unsubscribeCollapse: () => void;

  // parent の子として id のパネルを組む。見出しは [記号][題名] ……… [補足][開閉] の並びで、code が記号、
  // title が題名。補足は `${id}-meta`、畳んだときの要約は `${id}-summary` の data-id で引ける。
  // 折りたたみ状態は現在のビューでのこの id の保存値、無ければ defaultCollapsed。
  // persistent は見出しと本文のあいだへ置き、畳んでも残る内容(検索・絞り込みなど)。
  public constructor(
    parent: HTMLElement, collapse: PanelCollapse, id: string, code: string, title: string,
    defaultCollapsed: PanelDefaultCollapsed = false, persistent?: HTMLElement,
    options: PanelChromeOptions = {},
  ) {
    this.el = document.createElement('div');
    this.el.id = id;
    this.el.dataset['id'] = id;
    this.el.className = 'panel panel-chrome';

    // 見出し行(記号・題名・補足・畳んだときの要約)と本文を組む。開閉ボタンは配線時に末尾へ足される。
    const head = document.createElement('div');
    head.className = 'ui-head';
    const codeEl = document.createElement('span');
    codeEl.className = 'ui-section-code';
    codeEl.setAttribute('aria-hidden', 'true');
    codeEl.textContent = code;
    this.titleEl = document.createElement('h3');
    this.titleEl.textContent = title;
    const metaEl = document.createElement('span');
    metaEl.className = 'ui-head-meta';
    metaEl.dataset['id'] = `${id}-meta`;
    const summaryEl = document.createElement('span');
    summaryEl.className = 'ui-head-meta is-summary';
    summaryEl.dataset['id'] = `${id}-summary`;
    head.append(codeEl, this.titleEl, metaEl, summaryEl);
    this.el.appendChild(head);
    this.metaEl = metaEl;
    this.summaryEl = summaryEl;

    if (persistent !== undefined) this.el.appendChild(persistent);

    this.body = document.createElement('div');
    this.body.className = 'panel-chrome-body';
    this.el.appendChild(this.body);

    // 殻を先に親へ置く。外置きモードではトグルも同じ親へ足すため、殻→トグルの並びが
    // 従来の DOM 順(パネル本体のあとにトグル)と一致する。
    parent.appendChild(this.el);

    const mode = options.collapseMode ?? { kind: 'inline' };
    const labels = options.collapseLabels ?? {
      expandedGlyph: COLLAPSE_EXPANDED_GLYPH,
      collapsedGlyph: COLLAPSE_COLLAPSED_GLYPH,
      expandedTitle: `${title}を折りたたむ`,
      collapsedTitle: `${title}を開く`,
    };
    // 外置きモードでは殻全体が折りたたみの対象で、見出しクリックでは畳めない。
    // 内置きモードでは従来どおり見出しクリックとトグルの両方から畳める。
    // 殻に目印のクラスを付け、畳んだときの表示は PanelChrome 側の CSS が持つ。
    if (mode.kind === 'external') this.el.classList.add('panel-chrome--external');
    this.unsubscribeCollapse = collapse.wire({
      toggleRoot: mode.kind === 'external' ? mode.toggleRoot : head,
      toggleId: mode.kind === 'external' ? (mode.toggleId ?? `${id}-collapse`) : `${id}-collapse`,
      toggleClassName: mode.kind === 'external'
        ? (mode.toggleClassName ?? 'panel-chrome-collapse')
        : 'panel-chrome-collapse',
      target: mode.kind === 'external' ? this.el : this.body,
      labels,
      storageId: id,
      defaultCollapsed,
      extraHitEls: mode.kind === 'external' ? [] : [this.titleEl],
    });
  }

  // ゲーム状態由来の表示/非表示を .hidden クラスで切り替える。折りたたみ(利用者の
  // 好み)とは別軸 — 隠れている間に畳み外ししても、再表示時にその状態のまま出てくる。
  public setHidden(hidden: boolean): void {
    this.el.classList.toggle('hidden', hidden);
  }

  // 見出しの補足へ text を書く。畳んだときは補足が隠れ、要約が代わりに出る。
  public setMeta(text: string): void {
    this.metaEl.textContent = text;
  }

  // 畳んだときに見出しへ出す要約を text にする。空なら畳んだときに補足は出ない。
  public setSummary(text: string): void {
    this.summaryEl.textContent = text;
  }

  // 折りたたみ配線の購読をやめ、パネル要素を取り除く。常設パネルは破棄されないので呼ばない。
  public dispose(): void {
    this.unsubscribeCollapse();
    this.el.remove();
  }
}

// PanelChrome が組んだ見出し・本文・開閉ボタンを、アクセシブルな一領域として関連付ける。
export function configurePanelRegion(panel: PanelChrome): void {
  const titleId = `${panel.el.id}-title`;
  const bodyId = `${panel.el.id}-body`;
  panel.el.setAttribute('role', 'region');
  panel.el.setAttribute('aria-labelledby', titleId);
  panel.titleEl.id = titleId;
  panel.body.id = bodyId;

  // 開閉ボタンへ aria 属性を与え、開閉状態が変わるたびに読み上げ名を更新する。
  const toggle = panel.el.querySelector<HTMLElement>('.panel-chrome-collapse');
  if (!toggle) return;
  toggle.setAttribute('type', 'button');
  toggle.setAttribute('aria-controls', bodyId);
  const syncAccessibleName = (): void => toggle.setAttribute('aria-label', toggle.title);
  syncAccessibleName();
  toggle.addEventListener('click', syncAccessibleName);
}
