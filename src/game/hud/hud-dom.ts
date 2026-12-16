// HUD の静的 DOM/スタイル構築。
import { KEY_MAPPING as K } from '../../input-devices/key-mapping';
import type { HudShell } from '../../hud-kit/hud-shell';
import { createHudElement } from '../../hud-kit/hud-element';
import { instrumentRowHtml } from '../../hud-kit/dom-elements';
import { HelpPanel } from './windows/help-panel';
import { PanelChrome, configurePanelRegion } from './panel-chrome';
import { HudEls } from './hud-els';
import { LAYOUT_TOKENS_STYLE } from './style/rail-layout-tokens';
import { SKELETON_STYLE } from './style/skeleton-style';
import { COMBAT_PANEL_ROWS_STYLE } from './style/vessel-burn-panels-style';
import { PLAN_PANEL_STYLE } from './style/plan-panel-style';
import { VIEW_OPTIONS_PANEL_STYLE } from './style/view-options-panel-style';
import { PREDICT_PANEL_STYLE } from './style/display-timeline-panel-style';
import { FRAME_CONTROLS_STYLE } from './style/frame-controls-style';
import { ORBIT_GUIDE_STYLE } from './style/orbit-guide-style';
import { STAGE_CONTROLS_STYLE } from './style/stage-controls-style';
import { OBJECT_PLACER_STYLE } from './style/object-placer-style';
import { STAGE_STATUS_STYLE } from './style/stage-status-style';
import { ARMAMENT_BAND_STYLE } from './style/armament-band-style';
import { COMBAT_VIEW_STYLE } from './style/combat-view-style';
import { MAP_VIEW_STYLE } from './style/map-view-style';
import { SHIP_CONSTRUCTION_STYLE } from './style/ship-construction-style';
import { EDITORIAL_DATA_STYLE } from '../../hud-kit/style/editorial-data-style';
import { isCompactViewport } from '../../hud-kit/breakpoints';
import { startViewportTracking } from '../../hud-kit/visual-viewport';
import { injectCommonUiStyle } from '../../hud-kit/style/common-ui-style';
import type { RenderStyle } from '../../render/render-style';
import type { ViewMode } from '../view/view-mode';
import {
  Button, buildCollapseToggle, EDGE_GRIP_HORIZONTAL_CLASS, EDGE_GRIP_VERTICAL_CLASS, type CollapseToggleLabels,
} from '../../hud-kit/widgets';
import { createKeyCap } from '../../hud-kit/dom-elements';
import type { PanelCollapse } from './panel-chrome';

// 後に定義した CSS ルールが優先されるため、トークン→骨格→パネル群→ビューの順に連結する。
const STYLE =
  LAYOUT_TOKENS_STYLE + SKELETON_STYLE + EDITORIAL_DATA_STYLE
  + COMBAT_PANEL_ROWS_STYLE
  + PLAN_PANEL_STYLE + VIEW_OPTIONS_PANEL_STYLE + PREDICT_PANEL_STYLE
  + FRAME_CONTROLS_STYLE + ORBIT_GUIDE_STYLE + STAGE_CONTROLS_STYLE
  + OBJECT_PLACER_STYLE + STAGE_STATUS_STYLE + ARMAMENT_BAND_STYLE
  + COMBAT_VIEW_STYLE + MAP_VIEW_STYLE + SHIP_CONSTRUCTION_STYLE;


// 組み上がった HUD の DOM への参照一式。
interface HudDomRefs {
  readonly combatRoot: HudViewRoot;
  readonly mapRoot: HudViewRoot;
  readonly helpPanel: HelpPanel;
  readonly els: HudEls;
  // 常設パネルの表示/非表示の唯一の入口 (PanelChrome.setHidden) を持つ外枠。
  readonly chromes: HudPanelChromes;
}

// 常設パネル5枚の外枠。表示/非表示は各パネルがここ経由でだけ切り替える。
interface HudPanelChromes {
  readonly vessel: PanelChrome;
  readonly orbit: PanelChrome;
  readonly burnManagement: PanelChrome;
  readonly target: PanelChrome;
  readonly enemies: PanelChrome;
}

/** 戦闘/マップそれぞれが所有する HUD の DOM ルート。 */
interface HudViewRoot {
  readonly element: HTMLElement;
  readonly leftRail: HTMLElement;
  readonly rightRail: HTMLElement;
}

// root の左右どちらかのレールを返す。レールが無ければ root。
export function hudRail(root: HTMLElement, side: 'left' | 'right'): HTMLElement {
  return root.querySelector<HTMLElement>(`.hud-rail-${side}`) ?? root;
}

// 上部バーの収納グリップの字形と読み上げ名。字形は押したときにバーが動く向き。
const TOP_BAR_TOGGLE_LABELS: CollapseToggleLabels = {
  expandedGlyph: '▲',
  collapsedGlyph: '▼',
  expandedTitle: '上部バーを収納',
  collapsedTitle: '上部バーを開く',
};

// レール収納トグルの字形と読み上げ名を、開く向き(左右)から組む。
function railToggleLabels(side: 'left' | 'right'): CollapseToggleLabels {
  const label = side === 'left' ? '左' : '右';
  return {
    expandedGlyph: side === 'left' ? '◀' : '▶',
    collapsedGlyph: side === 'left' ? '▶' : '◀',
    expandedTitle: `${label}パネルを閉じる`,
    collapsedTitle: `${label}パネルを開く`,
  };
}

// レールの収納トグルを配線する。折りたたみ状態はビュー別に保存し、一度も操作されていなければ
// compact 幅のとき畳んで始める。
function buildRailToggle(
  root: HTMLElement, rail: HTMLElement, collapse: PanelCollapse, side: 'left' | 'right', view: ViewMode,
): void {
  collapse.wire({
    toggleRoot: root,
    toggleId: `hud-${view}-rail-toggle-${side}`,
    toggleClassName: `rail-toggle rail-toggle-${side} ${EDGE_GRIP_VERTICAL_CLASS}`,
    target: rail,
    labels: railToggleLabels(side),
    storageId: `hud-rail-${side}`,
    defaultCollapsed: () => isCompactViewport(),
  });
}

// 戦闘/マップ一方ぶんの HUD ルートを組む。
function buildViewRoot(parent: HTMLElement, collapse: PanelCollapse, id: string, view: ViewMode): HudViewRoot {
  const element = createHudElement('div', id, parent, `hud-view-root hud-${view}-root`);
  // パネルの置き場は左右のレールで、それぞれ収納トグルを持つ。
  const leftRail = createHudElement(
    'div', `${id}-rail-left`, element, 'hud-rail hud-rail-left',
  );
  const rightRail = createHudElement(
    'div', `${id}-rail-right`, element, 'hud-rail hud-rail-right',
  );
  buildRailToggle(element, leftRail, collapse, 'left', view);
  buildRailToggle(element, rightRail, collapse, 'right', view);
  trackHudRailOccupancy(element, leftRail, rightRail);
  return { element, leftRail, rightRail };
}

// PanelChrome が組んだ見出し・本文・開閉ボタンを、アクセシブルな一領域として関連付ける。
function configureCombatPanel(panel: PanelChrome): void {
  panel.el.classList.add('combat-panel');
  configurePanelRegion(panel);
}

// STYLE の CSS を <head> に注入する。
function injectStyle(): void {
  injectCommonUiStyle();
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
}

// 常設 VESSEL パネルを右レールへ組む。外枠を返し、表示/非表示は呼び出し側が
// その setHidden へ寄せる。
function buildVesselStatusPanel(rightRail: HTMLElement, collapse: PanelCollapse): PanelChrome {
  const status = new PanelChrome(rightRail, collapse, 'hud-vessel-status', 'VSL', '艦のステータス');
  configureCombatPanel(status);
  const pip = (id: string): string => `<output class="ui-pip" data-id="${id}">—</output>`;
  // 計器の行(燃料・RCS・出力・動圧・各モード)と、展開・スロットル・主要操作の置き場。弾薬は武装の帯に置く(UI-DESIGN.md §8)。
  status.body.innerHTML = `
    <div class="ui-rows has-keys">
      ${instrumentRowHtml({ label: '主燃料', gaugeId: 'main-fuel-meter', valueId: 'main-fuel-value' })}
      ${instrumentRowHtml({ label: 'RCS 燃料', gaugeId: 'rcs-fuel-meter', valueId: 'rcs-fuel-value' })}
      ${instrumentRowHtml({ label: 'RCS 制動', keys: K.rcsDampToggle.label, valueHtml: pip('rcs') })}
      ${instrumentRowHtml({
        label: '並進出力', gaugeId: 'throttle-meter', valueId: 'throttle-value',
        keys: `${K.throttleLow.label}–${K.throttleMax.label}`,
      })}
      ${instrumentRowHtml({ label: '動圧', rowId: 'qdyn-row', gaugeId: 'qdyn-gauge', valueId: 'qdyn-value' })}
      ${instrumentRowHtml({ label: '微調整', keys: K.fineAttitudeToggle.label, valueHtml: pip('fine') })}
      ${instrumentRowHtml({ label: '進行方向ホールド', keys: K.progradeHoldToggle.label, valueHtml: pip('prohold') })}
    </div>
    <div class="vessel-deploy-controls" data-id="vessel-deploy-controls" role="group" aria-label="太陽電池パドル・放熱板の収納展開"></div>
    <div class="status-throttle-touch" data-id="status-throttle-touch"></div>
    <div class="panel-actions" data-id="status-actions" role="group" aria-label="機体の主要操作">
      <div class="vessel-construction hidden" data-id="vessel-construction-row"></div>
    </div>`;
  return status;
}

// 常設 ORBIT パネルを左レールへ組む。軌道は map の主情報なので、compact 以外では開いて始める。
function buildOrbitInfoPanel(leftRail: HTMLElement, collapse: PanelCollapse): PanelChrome {
  const orbit = new PanelChrome(
    leftRail, collapse, 'hud-orbit', 'ORB', '軌道', () => isCompactViewport(),
  );
  configureCombatPanel(orbit);
  // 読み順: 高度/速度(答え) → 遠地点/近地点/傾斜角/周期(形) → 飛行環境 → 基準と操作。
  orbit.body.innerHTML = `
    <div class="ui-pair">
      <div class="ui-readout">
        <output class="ui-readout-value" data-id="alt">—</output>
        <span class="ui-readout-cap">高度</span>
      </div>
      <div class="ui-readout is-s">
        <output class="ui-readout-value" data-id="spd">—</output>
        <span class="ui-readout-cap">速度</span>
      </div>
    </div>
    <div class="ui-rows orbit-shape">
      ${instrumentRowHtml({ label: '遠地点', labelId: 'ap-label', valueId: 'ap' })}
      ${instrumentRowHtml({ label: '近地点', labelId: 'pe-label', valueId: 'pe' })}
      ${instrumentRowHtml({ label: '傾斜角', valueId: 'inc' })}
      ${instrumentRowHtml({ label: '周期', valueId: 'prd' })}
    </div>
    <div class="ui-sub">飛行環境</div>
    <div class="ui-rows">
      ${instrumentRowHtml({ label: '動圧', rowId: 'orbit-qdyn-row', gaugeId: 'qdyn-meter', valueId: 'qdyn' })}
      ${instrumentRowHtml({ label: '船体温度', rowId: 'temp-row', gaugeId: 'temp-meter', valueId: 'temp' })}
    </div>
    <div class="orbit-controls">
      <div data-id="reference-row"></div>
      <div class="panel-actions" data-id="orbit-actions" role="group" aria-label="軌道の操作"></div>
    </div>`;
  return orbit;
}

// ブースター燃焼管理パネルを左レールへ組む。
function buildBurnManagementPanel(leftRail: HTMLElement, collapse: PanelCollapse): PanelChrome {
  const burnManagement = new PanelChrome(
    leftRail, collapse, 'burn-management-panel', 'BRN', '燃焼管理',
  );
  configureCombatPanel(burnManagement);
  // 段数・総質量・最後尾燃料・燃焼状態の行と、ブースター操作の置き場。
  burnManagement.body.innerHTML = `
    <dl class="metric-list burn-management-metrics">
      <div class="row metric">
        <dt class="k">接続段数</dt><dd class="v"><output data-id="burn-stage-count">—</output></dd>
      </div>
      <div class="row metric">
        <dt class="k">総質量</dt><dd class="v"><output data-id="burn-total-mass">—</output></dd>
      </div>
      <div class="row metric">
        <dt class="k">最後尾燃料</dt>
        <dd class="v burn-fuel-readout">
          <span class="burn-fuel-meter" data-id="burn-active-fuel-meter"></span>
          <output class="burn-fuel-value" data-id="burn-active-fuel-value">—</output>
        </dd>
      </div>
      <div class="row metric">
        <dt class="k">燃焼状態</dt><dd class="v"><output data-id="burn-state" aria-live="polite">—</output></dd>
      </div>
    </dl>
    <div class="metric-list burn-module-list" data-id="burn-module-list" aria-label="ブースターとデカプラー"></div>`;
  return burnManagement;
}

// 建造は右レールの一パネルではなく、中央3Dを空けた独立 Workspace として組む。
function buildShipConstructionWorkspace(parent: HTMLElement): void {
  const construction = createHudElement(
    'section', 'ship-construction-panel', parent, 'construction-workspace hidden',
  );
  construction.dataset.id = 'ship-construction-panel';
  construction.dataset['mobilePane'] = 'catalog';
  construction.setAttribute('aria-label', '船体建造');

  // カタログ(左)・手元バー(中央下)・船体の状態(右)の3区画。中央の残りは3D船体のため意図的に空ける。
  construction.innerHTML = `
    <nav class="construction-mobile-tabs" data-id="construction-mobile-tabs" aria-label="建造表示切替"></nav>
    <aside class="construction-pane construction-pane-left ui-surface-focus" aria-label="モジュールカタログ">
      <header class="construction-target">
        <strong data-id="construction-ship-name">—</strong>
      </header>
      <section class="construction-catalog" aria-label="モジュールカタログ">
        <div data-id="construction-category-tabs"></div>
        <div class="construction-module-cards" data-id="construction-module-cards"></div>
      </section>
    </aside>

    <div class="construction-hand ui-surface-focus" data-id="construction-hand" aria-label="手元">
      <div class="construction-hand-status">
        <span class="construction-hand-state" data-id="construction-hand-state">—</span>
        <strong class="construction-hand-name" data-id="construction-hand-name">—</strong>
        <output class="construction-hand-orientation" data-id="construction-hand-orientation"></output>
      </div>
      <div class="construction-button-row" data-id="construction-hand-actions" role="group" aria-label="手元の操作">
      </div>
      <p class="construction-hand-reason ui-status-note ui-status-note--warning hidden" data-id="construction-hand-reason"></p>
      <p class="construction-note hidden" data-id="construction-hand-note"></p>
    </div>

    <aside class="construction-pane construction-pane-right ui-surface-focus" aria-label="船体の状態">
      <div class="construction-role-row">
        <span class="ui-data-label">役割</span><output data-id="construction-role">物資</output>
      </div>
      <div class="construction-state-tabs" data-id="construction-state-tabs"></div>
      <section class="construction-state-body" data-id="construction-state-performance" aria-label="性能">
        <div class="construction-metrics" aria-label="船体全体の性能">
          <div class="construction-metric">
            <span class="ui-data-label">モジュール数</span><output data-id="construction-count">0</output>
          </div>
          <div class="construction-metric">
            <span class="ui-data-label">質量</span><output data-id="construction-mass">0 kg</output>
            <small class="ui-delta" data-id="construction-mass-preview"></small>
          </div>
          <div class="construction-metric construction-hp-row">
            <span class="ui-data-label">HP</span><div data-id="construction-hp-meter"></div>
            <output data-id="construction-hp">0 / 0</output><small class="ui-delta" data-id="construction-hp-preview"></small>
          </div>
          <div class="construction-metric"><span class="ui-data-label">Δv(満載)</span><output data-id="construction-delta-v">—</output><small class="ui-delta" data-id="construction-delta-v-preview"></small></div>
          <div class="construction-metric"><span class="ui-data-label">加速度(満載)</span><output data-id="construction-acceleration">—</output><small class="ui-delta" data-id="construction-acceleration-preview"></small></div>
          <div class="construction-metric"><span class="ui-data-label">推力</span><output data-id="construction-thrust">0</output><small class="ui-delta" data-id="construction-thrust-preview"></small></div>
          <div class="construction-metric"><span class="ui-data-label">主燃料容量</span><output data-id="construction-main-fuel">0</output><small class="ui-delta" data-id="construction-main-fuel-preview"></small></div>
          <div class="construction-metric"><span class="ui-data-label">RCS 燃料容量</span><output data-id="construction-rcs-fuel">0</output><small class="ui-delta" data-id="construction-rcs-fuel-preview"></small></div>
          <div class="construction-metric"><span class="ui-data-label">発電</span><output data-id="construction-power">0</output><small class="ui-delta" data-id="construction-power-preview"></small></div>
          <div class="construction-metric"><span class="ui-data-label">放熱面積</span><output data-id="construction-radiation">0</output><small class="ui-delta" data-id="construction-radiation-preview"></small></div>
        </div>
      </section>
      <section class="construction-state-body hidden" data-id="construction-state-targets" aria-label="取り付け候補">
        <div class="construction-slots" data-id="construction-slots" aria-label="接続候補"></div>
      </section>
      <section class="construction-state-body hidden" data-id="construction-state-history" aria-label="操作履歴">
        <div class="construction-history-list" data-id="construction-history-list" aria-label="操作履歴の一覧"></div>
        <div class="construction-button-row" data-id="construction-history-actions" role="group" aria-label="取り消しとやり直し"></div>
      </section>
      <div class="construction-estimate construction-metrics" aria-label="建造の費用と時間の見込み">
        <div class="construction-metric">
          <span class="ui-data-label">建造費</span><output data-id="construction-estimate-cost">0 素材</output>
        </div>
        <div class="construction-metric">
          <span class="ui-data-label">組立時間</span><output data-id="construction-estimate-time">00:00:00</output>
        </div>
        <div class="construction-metric">
          <span class="ui-data-label">使える素材</span><output data-id="construction-estimate-available">0 kg</output>
        </div>
      </div>
      <div class="construction-close-actions" data-id="construction-close-actions" role="group" aria-label="建造の締めくくり"></div>
    </aside>`;
}

// 常設 TARGET パネルを右レールへ組む。ロック対象が無い間は隠す。
function buildTargetPanel(rightRail: HTMLElement, collapse: PanelCollapse): PanelChrome {
  const target = new PanelChrome(rightRail, collapse, 'hud-target', 'TGT', 'ターゲット');
  configureCombatPanel(target);
  target.setHidden(true);
  // 識別行・距離と接近速度(答え)・相対速度と装甲の行・案内。
  target.body.innerHTML = `
    <div data-id="tgtbody">
      <div class="ui-ident is-tgt">
        <span class="ui-ident-glyph" aria-hidden="true">⌖</span>
        <strong class="ui-ident-name" data-id="tgtname" aria-live="polite">—</strong>
      </div>
      <div class="ui-pair target-readouts">
        <div class="ui-readout is-m is-tgt">
          <output class="ui-readout-value" data-id="tgt-dist">—</output>
          <span class="ui-readout-cap">距離</span>
        </div>
        <div class="ui-readout is-s">
          <output class="ui-readout-value" data-id="tgt-closing">—</output>
          <span class="ui-readout-cap">接近速度</span>
        </div>
      </div>
      <div class="ui-rows">
        ${instrumentRowHtml({ label: '相対速度', valueId: 'tgt-relative-speed' })}
        ${instrumentRowHtml({ label: '装甲', rowId: 'tgt-armor-row', gaugeId: 'tgt-armor-meter', valueId: 'tgt-armor-value' })}
      </div>
      <p class="target-help">軌道要素は右クリック / 長押しで表示</p>
    </div>`;
  return target;
}

// 常設 ENEMIES パネルを右レールへ組む。残数は見出しの補足に出す。
function buildEnemiesPanel(rightRail: HTMLElement, collapse: PanelCollapse): PanelChrome {
  const enemies = new PanelChrome(rightRail, collapse, 'hud-enemies', 'CNT', '敵一覧', isCompactViewport());
  configureCombatPanel(enemies);
  enemies.body.innerHTML = `<ol class="ui-list" data-id="elist" aria-label="距離順の戦闘対象"></ol>`;
  return enemies;
}

// 常設の情報パネル群を左右のレールへ組む。外枠を返し、表示/非表示は呼び出し側が
// 各パネルの setHidden へ寄せる。
function buildInfoPanels(
  leftRail: HTMLElement, rightRail: HTMLElement, collapse: PanelCollapse,
): HudPanelChromes {
  return {
    vessel: buildVesselStatusPanel(rightRail, collapse),
    orbit: buildOrbitInfoPanel(leftRail, collapse),
    burnManagement: buildBurnManagementPanel(leftRail, collapse),
    target: buildTargetPanel(rightRail, collapse),
    enemies: buildEnemiesPanel(rightRail, collapse),
  };
}

// マップビューの縮尺バーを組む。
function buildMapScale(root: HTMLElement): void {
  const mapScale = createHudElement('div', 'hud-map-scale', root, 'ui-surface-quiet');
  mapScale.dataset.id = 'map-scale';
  mapScale.setAttribute('aria-label', 'マップ縮尺');
  // 数値表示と、その下の目盛りルーラー。
  mapScale.innerHTML = `
    <div><span class="map-scale-value" data-id="map-scale-value"></span></div>
    <div class="map-scale-ruler" data-id="map-scale-ruler">
      <span class="map-scale-tick start"></span><span class="map-scale-tick q1"></span>
      <span class="map-scale-tick mid"></span><span class="map-scale-tick q3"></span>
      <span class="map-scale-tick end"></span>
    </div>`;
}

// 画面全体のトップバーを組み、その要素を返す。
function buildTopBar(root: HTMLElement): HTMLElement {
  const bar = createHudElement('section', 'hud-topbar', root, 'ui-surface-quiet');
  bar.setAttribute('aria-label', 'Mission status');
  // タイトル画面の status block と同じ語彙で、workspace → context → mission time の順に読む。
  bar.classList.add('editorial-instrument');
  bar.innerHTML = `
    <div class="gs-status-head">
      <span class="ui-section-code" aria-hidden="true">MIS</span>
      <span class="ui-data-context">MISSION STATUS</span>
      <output class="gs-alarm-lamp hidden" data-id="alarm-lamp" aria-label="警報"></output>
      <span class="gs-workspace ui-data-context" aria-label="現在のHUDワークスペース"></span>
    </div>
    <div class="gs-row" id="hud-viewbadge" data-id="gs-viewrow"></div>
    <div class="gs-metrics">
      <div class="gs-metric gs-metric-time">
        <span class="ui-data-label">MISSION TIME</span>
        <output class="v" data-id="met" role="button" tabindex="0" title="クリックして時刻の表記を切り替え">—</output>
      </div>
      <div class="gs-metric">
        <span class="ui-data-label">SIM RATE</span>
        <div class="gs-speed-holder" data-id="sim-speed"></div>
      </div>
      <div class="gs-metric">
        <span class="ui-data-label">NODE WARP</span>
        <output class="v" data-id="node-warp-remain">—</output>
      </div>
    </div>`;
  return bar;
}

// 視点リセット操作の受け口となるボタンを組む。
function buildChaseReset(root: HTMLElement): void {
  const button = new Button('⟲', () => {}, undefined, 'icon');
  button.element.id = 'hud-chase-reset';
  button.element.dataset.id = 'chase-reset';
  button.element.setAttribute('aria-label', '視点をリセット');
  button.element.title = '視点をリセット';
  root.appendChild(button.element);
}

// 右上の常設バッジ列を組む。
function buildChromeActions(
  root: HTMLElement, chrome: HTMLElement, helpPanel: HelpPanel, onPauseBadge: () => void,
): void {
  const actions = createHudElement('div', 'hud-chrome-actions', chrome);
  buildWideScreenToggle(actions, root);
  buildPauseBadge(actions, onPauseBadge);
  buildHelpBadge(actions, helpPanel);
}

// 共通の HUD アクションボタンと、任意のショートカット表示を組む。
function buildChromeAction(
  host: HTMLElement, id: string, glyph: string, keyLabel: string | null,
  label: string, onPress: () => void,
): { action: HTMLElement; button: Button } {
  const action = document.createElement('span');
  action.className = 'hud-action';
  const button = new Button(glyph, onPress, undefined, 'icon');
  button.element.id = id;
  button.element.setAttribute('aria-label', label);
  button.element.title = label;
  action.appendChild(button.element);
  if (keyLabel !== null) action.appendChild(createKeyCap(keyLabel));
  host.appendChild(action);
  return { action, button };
}

// 画面を広く使うモードの状態を保持する。
let wideScreenOn = false;
let wideScreenButton: Button | null = null;

// 画面を広く使うモード(Tab キーと右上ボタン)を切り替える。
export function toggleHudWideScreen(root: HTMLElement): void {
  wideScreenOn = !wideScreenOn;
  root.classList.toggle('hud-wide', wideScreenOn);
  wideScreenButton?.setOn(wideScreenOn);
}

// 上部の全体ステータスバーの収納グリップを、バーの直後(同じ列の次の行)へ組む。収納の選択は保存しない。
function buildTopBarToggle(chrome: HTMLElement, topBar: HTMLElement): void {
  buildCollapseToggle(chrome, 'hud-topbar-toggle', EDGE_GRIP_HORIZONTAL_CLASS, topBar, TOP_BAR_TOGGLE_LABELS, [], () => {});
}

// 画面を広く使うモードの切り替えバッジ。タッチだけの利用者の入口になる。
function buildWideScreenToggle(actions: HTMLElement, hudRoot: HTMLElement): void {
  const { button } = buildChromeAction(
    actions, 'hud-wide-toggle', '⤢', K.wideScreenToggle.label, '画面を広く使う(TAB)',
    () => toggleHudWideScreen(hudRoot),
  );
  wideScreenButton = button;
  wideScreenButton.setOn(wideScreenOn);
}

// Esc キーと同じ開閉操作を呼び出すボタンを組む。
function buildPauseBadge(host: HTMLElement, onPause: () => void): void {
  const { action } = buildChromeAction(
    host, 'hud-pause-badge', '⚙', K.pauseMenu.label, 'ESC メニュー(ESC)', onPause,
  );
  action.classList.add('hud-action--touch');
}

// H キーを知らないマウス/タッチ操作者向けの、ヘルプパネルを開く常設バッジ。
function buildHelpBadge(host: HTMLElement, helpPanel: HelpPanel): void {
  buildChromeAction(
    host, 'hud-help-badge', '?', K.help.label, '操作ガイドを開く', () => helpPanel.open(),
  );
}

  // ResizeObserver 中のレイアウト変更を避け、同期処理を次フレームへ送る。
function deferredSync(sync: () => void): () => void {
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  };
}

// 上部の固定 UI が占める高さを HUD の配置へ反映する。
function trackHudChromeInset(root: HTMLElement, chrome: HTMLElement): void {
  // 表示中のクローム高を配置値へ反映する。
  const sync = (): void => {
    const height = Math.ceil(chrome.getBoundingClientRect().height);
    if (height > 0) root.style.setProperty('--hud-chrome-h', `${height}px`);
  };
  sync();
  requestAnimationFrame(sync);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(deferredSync(sync));
    observer.observe(chrome);
  }
}

// 左右レールが占める幅を HUD の配置へ反映する。
function trackHudRailOccupancy(root: HTMLElement, leftRail: HTMLElement, rightRail: HTMLElement): void {
  // 現在のレール占有量を配置値へ反映する。
  const sync = (): void => {
    const rootRect = root.getBoundingClientRect();
    if (rootRect.width <= 0) return;
    const leftRect = leftRail.getBoundingClientRect();
    const rightRect = rightRail.getBoundingClientRect();
    root.style.setProperty('--hud-left-rail-occupied', `${Math.max(0, Math.ceil(leftRect.right - rootRect.left))}px`);
    root.style.setProperty('--hud-right-rail-occupied', `${Math.max(0, Math.ceil(rootRect.right - rightRect.left))}px`);
  };
  sync();
  requestAnimationFrame(sync);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(deferredSync(sync));
    observer.observe(root);
    observer.observe(leftRail);
    observer.observe(rightRail);
  }
}

// HUD のスタイル・レイヤ・各パネルを構築し、DOM 参照をまとめて返す。
// onPauseBadge は⚙バッジの押下の受け口。
export function buildHudDom(
  shell: HudShell, collapse: PanelCollapse, renderStyle: RenderStyle, onPauseBadge: () => void,
): HudDomRefs {
  injectStyle();
  startViewportTracking();
  const { root, layers } = shell;
  // 模式図では白背景になるので、配色を切り替えられるよう現在のスタイルを属性で公開する。
  root.dataset['renderStyle'] = renderStyle;
  const combatRoot = buildViewRoot(layers.panel, collapse, 'hud-combat-root', 'combat');
  const mapRoot = buildViewRoot(layers.panel, collapse, 'hud-map-root', 'map');

  // 常設パネル群を組む。
  const chromes = buildInfoPanels(combatRoot.leftRail, combatRoot.rightRail, collapse);
  buildShipConstructionWorkspace(layers.panel);

  // 画面上端の状態・カメラ操作・ヘルプをまとめて配置する。
  const helpPanel = new HelpPanel(shell.overlayManager);
  const chrome = createHudElement('div', 'hud-chrome', layers.panel, 'hud-chrome');
  buildTopBarToggle(chrome, buildTopBar(chrome));
  const alarmBand = createHudElement('div', 'hud-alarm-band', chrome);
  alarmBand.dataset.id = 'alarm-band';
  alarmBand.classList.add('hidden');
  buildChaseReset(chrome);
  buildChromeActions(root, chrome, helpPanel, onPauseBadge);
  trackHudChromeInset(root, chrome);

  buildMapScale(mapRoot.element);
  createHudElement('div', 'hud-toast', layers.notify, 'ui-surface-focus');

  const els = new HudEls(root);
  return { combatRoot, mapRoot, helpPanel, els, chromes };
}
