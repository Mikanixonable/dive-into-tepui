// 軌道計画ノードの対話的 DOM レイヤ。ノードハンドル・Δv アーム・コンテキストメニューを
// 画面座標に絶対配置し、pointer イベントを処理してコールバックを発火する。
import { FONT_FAMILY, FONT_XS, Z_HUD_NODE_GIZMO } from '../../theme';
import { ContextMenu } from '../../hud-kit/windows/context-menu';
import { injectOnce } from '../../hud-kit/inject-style';
import { MenuCommon, type MenuAction } from '../menu-actions';
import type { OverlayManager } from '../../hud-kit/overlay-manager';

const NODE_GIZMO_DRAG_THRESHOLD_PX = 4; // ノードハンドルのクリック/ドラッグ判定しきい値 [px]

const DV_DRAG_LATCH_PX = 60; // これを超えるアーム基点からの変位でドラッグがラッチ状態に入る [px]

const STYLE = `
#hud #node-gizmo {
  position: fixed; inset: 0; pointer-events: none; z-index: ${Z_HUD_NODE_GIZMO};
  font-family: ${FONT_FAMILY}; user-select: none;
  -webkit-user-select: none;
}
#node-gizmo .gz-node {
  position: absolute; transform: translate(-50%, -50%);
  width: 22px; height: 22px; border-radius: 50%; touch-action: none;
  pointer-events: auto; cursor: grab;
  border: 2px solid var(--color-primary-hover); background: var(--color-primary-fill);
}
#node-gizmo .gz-node.on { border-color: var(--color-primary); background: var(--color-primary-fill-strong); }
#node-gizmo .gz-node .gz-lbl {
  position: absolute; top: 26px; left: 50%; transform: translateX(-50%);
  font-size: ${FONT_XS}; color: var(--text); white-space: nowrap;
  text-shadow: 0 0 4px var(--bg), 0 0 2px var(--bg);
}
#node-gizmo .gz-axis {
  position: absolute; transform: translate(-50%, -50%);
  width: var(--hit-target-min); height: var(--hit-target-min); border-radius: 50%; touch-action: none;
  pointer-events: auto; cursor: grab;
  background: transparent; border: none;
  color: var(--text); font-size: ${FONT_XS}; font-weight: bold; letter-spacing: 1px;
  display: flex; align-items: center; justify-content: center;
  text-shadow: 0 0 2px var(--bg), 0 0 4px var(--bg);
}
#node-gizmo .gz-axis:active { cursor: grabbing; color: var(--color-primary-hover); }
`;

// ノードハンドル1個の画面上の仕様。(x, y) は画面座標 [px]、dvMag はラベルに出す Δv [m/s]。
export interface NodeHandleSpec {
  readonly idx: number;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
  readonly dvMag: number;
}

// Δv アームハンドル1個の画面上の仕様。(x, y) は画面座標 [px]、(dirx, diry) はドラッグ変位を
// 射影する画面上の単位方向。
export interface AxisHandleSpec {
  readonly axis: 0 | 1 | 2;
  readonly sign: 1 | -1;
  readonly x: number;
  readonly y: number;
  readonly dirx: number;
  readonly diry: number;
  readonly label: string;
}

// ドラッグ中の Δv アーム。excessPx はラッチ前は null、ラッチ後は基点からの超過量 [px]。
interface AxisHandleDrag {
  readonly axis: 0 | 1 | 2;
  readonly sign: 1 | -1;
  readonly excessPx: number | null;
}

interface NodeEntry {
  readonly el: HTMLDivElement;
  readonly lbl: HTMLDivElement;
}

// ギズモ操作の受け手。ノードハンドル・Δv アーム・コンテキストメニューの操作を所有者へ知らせる。
export interface NodeGizmoCallbacks {
  // ノードハンドルがクリックされ、idx 番目のノードが選ばれたときに呼ばれる。
  readonly onNodeSelect: (idx: number) => void;
  // ノードハンドルがドラッグされ、ポインタが (clientX, clientY) へ動いたときに呼ばれる。
  readonly onNodeDragMove: (idx: number, clientX: number, clientY: number) => void;
  // ノードハンドルが (clientX, clientY) で右クリックされたときに呼ばれる。
  readonly onNodeContextMenu: (clientX: number, clientY: number) => void;
  // Δv アームが軸方向へ deltaPx [px] ドラッグされたときに呼ばれる(ラッチ前のみ)。
  readonly onAxisDrag: (axis: 0 | 1 | 2, sign: 1 | -1, deltaPx: number) => void;
  // コンテキストメニューで idx 番目のノードへのワープが選ばれたときに呼ばれる。
  readonly onMenuWarpTo: (idx: number) => void;
  // コンテキストメニューで idx 番目のノードの削除が選ばれたときに呼ばれる。
  readonly onMenuDelete: (idx: number) => void;
  // コンテキストメニューで idx 番目のノードへのフォーカスが選ばれたときに呼ばれる。
  readonly onMenuFocus: (idx: number) => void;
}

export class NodeGizmo {
  private readonly root: HTMLDivElement;
  private readonly nodeLayer: HTMLDivElement;
  private readonly axisLayer: HTMLDivElement;
  private readonly menu: ContextMenu<number, MenuAction>;
  private readonly nodeEls = new Map<number, NodeEntry>();
  private readonly axisEls: HTMLDivElement[] = [];

  private _axisHandleDrag: AxisHandleDrag | null = null;

  // ドラッグ中の Δv アーム。ドラッグしていなければ null。
  public get axisHandleDrag(): AxisHandleDrag | null { return this._axisHandleDrag; }

  // DOM レイヤとコンテキストメニューを構築する。root はハンドル/アーム自体を置くレイヤ。
  public constructor(
    root: HTMLElement, overlayManager: OverlayManager,
    private readonly callbacks: NodeGizmoCallbacks,
  ) {
    injectOnce('node-gizmo', STYLE);

    this.root = document.createElement('div');
    this.root.id = 'node-gizmo';
    root.appendChild(this.root);

    this.nodeLayer = document.createElement('div');
    this.root.appendChild(this.nodeLayer);
    this.axisLayer = document.createElement('div');
    this.root.appendChild(this.axisLayer);

    // メニュー選択を対応するノード操作コールバックへ橋渡しする。
    this.menu = new ContextMenu<number, MenuAction>(overlayManager, {
      onSelect: (act, idx) => {
        if (act === 'warp') this.callbacks.onMenuWarpTo(idx);
        else if (act === 'delete') this.callbacks.onMenuDelete(idx);
        else if (act === 'focus') this.callbacks.onMenuFocus(idx);
      },
    });
  }

  // 指定ノードに対するコンテキストメニューを開く。
  public openMenu(clientX: number, clientY: number, idx: number): void {
    this.menu.open(clientX, clientY, idx, [
      MenuCommon.warp(),
      MenuCommon.deleteNode(),
      MenuCommon.focus(),
      MenuCommon.cancel(),
    ]);
  }

  // コンテキストメニューを閉じる。
  public closeMenu(): void {
    this.menu.close();
  }

  // コンテキストメニューを片付け、ノードハンドル・Δv アームの DOM を取り除く。
  public dispose(): void {
    this.menu.dispose();
    this.root.remove();
  }

  // ノードハンドル・Δv アームの DOM を渡された仕様に同期する。仕様に無くなった要素は破棄する。
  public sync(nodes: readonly NodeHandleSpec[], axes: readonly AxisHandleSpec[] | null): void {
    const seen = new Set<number>();
    // ノードハンドルを仕様に合わせて追加・更新する。
    for (const n of nodes) {
      seen.add(n.idx);
      let entry = this.nodeEls.get(n.idx);
      if (!entry) {
        entry = this.createNodeEl(n.idx);
        this.nodeEls.set(n.idx, entry);
      }
      entry.el.style.left = `${n.x}px`;
      entry.el.style.top = `${n.y}px`;
      entry.el.classList.toggle('on', n.selected);
      entry.lbl.textContent = `NODE${n.idx + 1} ${n.dvMag.toFixed(1)}m/s`;
    }
    for (const [idx, entry] of this.nodeEls) {
      if (!seen.has(idx)) {
        entry.el.remove();
        this.nodeEls.delete(idx);
      }
    }

    // Δv アームの要素数を仕様に合わせて増減し、位置・向きを更新する。
    const count = axes?.length ?? 0;
    while (this.axisEls.length > count) {
      this.axisEls.pop()!.remove();
      // ドラッグを終えられるのは要素自身の pointer イベントだけなので、要素の消滅とドラッグ状態は
      // 必ず同時に切り替える。
      this._axisHandleDrag = null;
    }
    if (axes) {
      axes.forEach((a, i) => {
        let el = this.axisEls[i];
        if (!el) {
          el = this.createAxisEl();
          this.axisEls[i] = el;
        }
        el.style.left = `${a.x}px`;
        el.style.top = `${a.y}px`;
        el.textContent = a.label;
        el.dataset['axis'] = String(a.axis);
        el.dataset['sign'] = String(a.sign);
        el.dataset['dirx'] = String(a.dirx);
        el.dataset['diry'] = String(a.diry);
      });
    }
  }

  // ノードハンドルの DOM を作り、ドラッグ移動・クリック選択・右クリックメニューの
  // イベント処理を配線して返す。
  private createNodeEl(idx: number): NodeEntry {
    const el = document.createElement('div');
    el.className = 'gz-node';
    const lbl = document.createElement('div');
    lbl.className = 'gz-lbl';
    el.appendChild(lbl);
    this.nodeLayer.appendChild(el);

    let dragging = false;
    let moved = 0;
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button === 2) {
        e.preventDefault();
        this.callbacks.onNodeContextMenu(e.clientX, e.clientY);
        return;
      }
      if (e.button !== 0) return;
      dragging = true;
      moved = 0;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      if (moved > NODE_GIZMO_DRAG_THRESHOLD_PX) this.callbacks.onNodeDragMove(idx, e.clientX, e.clientY);
    });
    // ドラッグ量が閾値以下ならクリックとみなしてノード選択を発火する。
    const end = (e: PointerEvent): void => {
      if (!dragging) return;
      dragging = false;
      if (moved <= NODE_GIZMO_DRAG_THRESHOLD_PX) this.callbacks.onNodeSelect(idx);
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* すでに解放済みなら無視 */
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    return { el, lbl };
  }

  // Δv アームハンドルの DOM を作り、軸方向へのドラッグ量を通知するイベント処理を
  // 配線して返す。
  private createAxisEl(): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'gz-axis';
    this.axisLayer.appendChild(el);

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let totalProj = 0;
    let latched = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const axis = Number(el.dataset['axis'] ?? 0) as 0 | 1 | 2;
      const sign = Number(el.dataset['sign'] ?? 1) as 1 | -1;
      dragging = true;
      latched = false;
      totalProj = 0;
      lastX = e.clientX;
      lastY = e.clientY;
      this._axisHandleDrag = { axis, sign, excessPx: null };
      el.setPointerCapture(e.pointerId);
    });
    // 基点からの累積変位が DV_DRAG_LATCH_PX を超えるとラッチへ入る。ラッチ前は変位そのものを
    // onAxisDrag へ渡し、ラッチ後は超過量を axisHandleDrag に載せる。
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const dirx = Number(el.dataset['dirx'] ?? 0);
      const diry = Number(el.dataset['diry'] ?? 0);
      const axis = Number(el.dataset['axis'] ?? 0) as 0 | 1 | 2;
      const sign = Number(el.dataset['sign'] ?? 1) as 1 | -1;
      const proj = dx * dirx + dy * diry;
      totalProj += proj;
      if (!latched && Math.abs(totalProj) > DV_DRAG_LATCH_PX) latched = true;
      if (!latched) {
        this.callbacks.onAxisDrag(axis, sign, proj);
      } else {
        this._axisHandleDrag = { axis, sign, excessPx: Math.abs(totalProj) - DV_DRAG_LATCH_PX };
      }
    });
    // ドラッグ終了時にポインタキャプチャを解放し、ドラッグ状態を消す。
    const end = (e: PointerEvent): void => {
      dragging = false;
      latched = false;
      this._axisHandleDrag = null;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* すでに解放済みなら無視 */
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    return el;
  }
}
