// ゲーム画面の HUD のシェル。常設パネル群と描画先(root)を持ち、
// 毎フレーム渡された値へ同期して、トースト・ヘルプを出す。
import type { RenderStyle } from '../../render/render-style';
import { KEY_MAPPING as K } from '../../input-devices/key-mapping';
import { buildHudDom, toggleHudWideScreen } from './hud-dom';
import type { HudLayers } from './hud-layers';
import type { PanelCollapse } from './panel-chrome';
import type { ViewMode } from '../view/view-mode';
import type { CameraFrame } from '../../render/camera/camera-frame';
import { VesselPanel, type VesselPanelViewModel } from './panels/vessel-panel';
import { ArmamentBand, type ArmamentBandViewModel } from './panels/armament-band';
import { OrbitPanel, type OrbitPanelViewModel } from './orbit/orbit-panel';
import { TargetPanel, type TargetPanelViewModel } from './panels/target-panel';
import { EnemiesPanel, type EnemiesPanelViewModel } from './panels/enemies-panel';
import { BurnManagementPanel } from './panels/burn-management-panel';
import type { PresentationBurnManagement } from '../presentation-ports';
import { ShipConstructionPanel } from './panels/ship-construction-panel';
import { TopBar, type TopBarViewModel } from './panels/top-bar';
import { MapScaleBadge } from './panels/map-scale-badge';
import { OrbitAnalysisWindow, type OrbitAnalysisSubject } from './orbit/orbit-analysis-window';
import type { AnalysisChartSource } from './orbit/orbit-analysis-tab';
import type { Vec3 } from '../../math/vec3';
import type { OverlayLayers } from '../../hud-kit/overlay-layer';
import type { HudShell } from '../../hud-kit/hud-shell';
import type { OverlayManager } from '../../hud-kit/overlay-manager';
import type { SettingValue } from '../../settings/setting-value';
import type { MissionTimeFormat } from '../view/view-preferences';
import type { HelpPanel } from './windows/help-panel';
import type { HintKind, Notifier } from '../../hud-kit/notifier';
import { ConfirmationOverlay } from '../../hud-kit/windows/confirmation-overlay';
import { HudToast } from './hud-toast';
import { AlarmBand } from './alarm-band';
import type { ShipAlarms } from '../ship-alarms';
import { hudAttention, hudWorkspace } from './hud-workspace';

// 軌道分析ウィンドウを開く既定位置 [px]。
const ANALYSIS_WINDOW_OPEN_X = 320;
const ANALYSIS_WINDOW_OPEN_Y = 100;

// ランがこのフレームに常設パネルへ差し出す値。
export interface HudPanelViewModels {
  readonly topBar: TopBarViewModel;
  readonly vessel: VesselPanelViewModel | null;
  readonly armament: ArmamentBandViewModel | null;
  readonly orbit: OrbitPanelViewModel | null;
  readonly target: TargetPanelViewModel | null;
  readonly enemies: EnemiesPanelViewModel | null;
  readonly burnManagement: PresentationBurnManagement | null;
  // マップカメラの注視点の ECI 位置。
  readonly mapFocus: Vec3;
  readonly analysisSource: AnalysisChartSource;
  readonly analysisSubject: OrbitAnalysisSubject | null;
}

export class Hud implements HudLayers, Notifier {
  public get root(): HTMLElement { return this.shell.root; }
  public get layers(): OverlayLayers { return this.shell.layers; }
  public get overlayManager(): OverlayManager { return this.shell.overlayManager; }
  public readonly combatRoot: HTMLElement;
  public readonly mapRoot: HTMLElement;
  // ⚙バッジ(ESC メニューの代替操作ボタン)が押されたときの受け口。Hud はランを跨いで残り、
  // 受け手の入力はランごとに替わるため、bindPauseBadge で付け外しする。
  private onPauseBadge: (() => void) | null = null;
  private readonly helpPanel: HelpPanel;
  private readonly topBar: TopBar;
  private readonly alarmBand: AlarmBand;
  public readonly viewBadgeRow: HTMLElement;
  private readonly mapScaleBadge: MapScaleBadge;
  private readonly vesselPanel: VesselPanel;
  private readonly armamentBand: ArmamentBand;
  private readonly orbitPanel: OrbitPanel;
  private readonly targetPanel: TargetPanel;
  private readonly enemiesPanel: EnemiesPanel;
  private readonly burnManagementPanel: BurnManagementPanel;
  public readonly shipConstructionPanel: ShipConstructionPanel;
  public readonly constructionConfirm: ConfirmationOverlay;
  private orbitAnalysisWindow: OrbitAnalysisWindow | null = null;
  // 直近に見た目を合わせたビュー。DOM を組み替える差分の鍵。
  private chromeView: ViewMode | null = null;
  // 建造は ViewMode と独立した一時 workspace。ユーザーのパネル折りたたみ設定は変更しない。
  private constructionActive = false;
  private readonly toastBox: HudToast;

  // 画面の器の上に、ゲームの HUD の DOM を組む。renderStyle は組み立て時の見せ方で、
  // panelCollapse は各パネルの折りたたみトグルの配線役。
  public constructor(
    private readonly shell: HudShell, public readonly panelCollapse: PanelCollapse, renderStyle: RenderStyle,
    missionTimeFormat: SettingValue<MissionTimeFormat>,
    onMissionTimeFormatChange: (format: MissionTimeFormat) => void,
  ) {
    const { combatRoot, mapRoot, helpPanel, els, chromes } = buildHudDom(
      shell, panelCollapse, renderStyle, () => this.onPauseBadge?.(),
    );
    this.combatRoot = combatRoot.element;
    this.mapRoot = mapRoot.element;
    this.helpPanel = helpPanel;

    // 常設パネルを、data-id で引ける要素の一覧から組む。
    this.topBar = new TopBar(els, missionTimeFormat, onMissionTimeFormatChange);
    this.alarmBand = new AlarmBand(els);
    this.viewBadgeRow = els.get('gs-viewrow');
    this.mapScaleBadge = new MapScaleBadge(els);
    this.vesselPanel = new VesselPanel(els, chromes.vessel);
    this.armamentBand = new ArmamentBand(this.combatRoot);
    this.orbitPanel = new OrbitPanel(els, chromes.orbit, () => this.openOrbitAnalysis());
    this.targetPanel = new TargetPanel(els, chromes.target);
    this.enemiesPanel = new EnemiesPanel(els, chromes.enemies);
    this.burnManagementPanel = new BurnManagementPanel(els, chromes.burnManagement);
    this.shipConstructionPanel = new ShipConstructionPanel(els);
    this.constructionConfirm = new ConfirmationOverlay(this.overlayManager);
    this.toastBox = new HudToast(this.root);

    // ランがまだ無い状態の見た目で組み上げる。
    this.burnManagementPanel.sync(null);
    this.applyView('combat');
    this.applyHudProfile('combat', false);
  }

  // ⚙バッジの受け口を付け替える。配線側が物理 Esc と同じ仮想キーの経路へつなぐ。
  // null の間(ランが無い間)バッジを押しても何も起きない。
  public bindPauseBadge(handler: (() => void) | null): void {
    this.onPauseBadge = handler;
  }

  // 軌道分析ウィンドウを開く。既に開いていれば、その1枚を最前面へ持ち上げる。
  private openOrbitAnalysis(): void {
    if (this.orbitAnalysisWindow) {
      this.orbitAnalysisWindow.bringToFront();
      return;
    }
    const win = new OrbitAnalysisWindow(
      ANALYSIS_WINDOW_OPEN_X, ANALYSIS_WINDOW_OPEN_Y, this.overlayManager,
      () => { this.orbitAnalysisWindow = null; },
    );
    this.orbitAnalysisWindow = win;
  }

  // HUD の見た目を、始まったランのステージ stageId に合わせる。creative ステージでは、マップにも
  // 艦の状態パネルを出す。
  public beginRun(stageId: string): void {
    this.root.classList.toggle('creative-mode', stageId === 'creative');
  }

  // 建造モード中の HUD 表示ゲートを切り替える。ViewMode や折りたたみ保存値は書き換えない。
  public setConstructionMode(active: boolean): void {
    if (this.constructionActive === active) return;
    this.constructionActive = active;
    this.root.classList.toggle('construction-mode', active);
    document.body.classList.toggle('hud-construction-mode', active);
    this.applyHudProfile(this.chromeView ?? 'combat', false);
  }

  // ランが畳まれたときに、ランの見た目とパネルが掴んでいるランの値・操作の口を落とす。
  public clearRunPanels(): void {
    this.root.classList.remove('creative-mode');
    this.root.classList.remove('construction-mode');
    document.body.classList.remove('hud-construction-mode');
    this.constructionActive = false;
    this.applyHudProfile(this.chromeView ?? 'combat', false);
    // パネルが掴んでいるランの値と操作の口を、null の状態へ同期する。
    this.topBar.sync(null, null, 0);
    this.alarmBand.sync(null);
    this.vesselPanel.sync(null, 0);
    this.armamentBand.sync(null);
    this.orbitPanel.sync(null, 0);
    this.targetPanel.sync(null, 0);
    this.enemiesPanel.sync(null, 0);
    this.burnManagementPanel.sync(null);
  }

  // view で表に出ている常設パネルと、警報帯・控えられたトーストを同期する。
  // camera はこのフレームの表示カメラで、縮尺表示が読む。alarms は鳴っている警報。
  // nowMs はフレームの実時刻 [ms]。
  public syncPanels(
    view: ViewMode, panels: HudPanelViewModels, alarms: ShipAlarms, camera: CameraFrame, nowMs: number,
  ): void {
    const map = view === 'map';
    this.panelCollapse.sync(view);
    this.applyView(view);
    this.applyHudProfile(view, panels.target !== null);
    // 両ビュー共通のパネル。
    this.burnManagementPanel.sync(panels.burnManagement);
    this.topBar.sync(panels.topBar, alarms, nowMs);
    this.alarmBand.sync(alarms);
    this.orbitPanel.sync(panels.orbit, nowMs);
    // ビュー固有のパネル。
    if (map) {
      this.mapScaleBadge.sync(camera.scale, panels.mapFocus);
    } else {
      this.vesselPanel.sync(panels.vessel, nowMs);
      this.armamentBand.sync(panels.armament);
      this.targetPanel.sync(panels.target, nowMs);
      this.enemiesPanel.sync(panels.enemies, nowMs);
    }
    this.orbitAnalysisWindow?.sync(panels.analysisSource, panels.analysisSubject, nowMs);
    this.toastBox.sync(nowMs);
  }

  // workspace は画面の大分類、attention は flight 内の一時的な強調状態。DOM再配置ではなく
  // dataset と CSS で表現し、ターゲット取得時にもパネル位置を揺らさない。
  private applyHudProfile(view: ViewMode, hasCombatTarget: boolean): void {
    this.root.dataset['workspace'] = hudWorkspace(view, this.constructionActive);
    this.root.dataset['attention'] = hudAttention(view, this.constructionActive, hasCombatTarget);
  }

  // 表に出す HUD ルートと、両ビューで1つを使い回すパネルの置き場を view へ揃える。
  private applyView(view: ViewMode): void {
    if (this.chromeView === view) return;
    this.chromeView = view;
    const map = view === 'map';
    const orbit = this.root.querySelector<HTMLElement>('#hud-orbit');
    const burnManagement = this.root.querySelector<HTMLElement>('#burn-management-panel');
    const leftRail = (map ? this.mapRoot : this.combatRoot)
      .querySelector<HTMLElement>('.hud-rail-left');
    if (orbit && burnManagement && leftRail) {
      const viewOptions = map ? leftRail.querySelector<HTMLElement>('#hud-view-options') : null;
      // Orbit → Burn management → View Options の順で、単一の DOM をビュー間で移動する。
      if (map) {
        leftRail.insertBefore(orbit, viewOptions ?? leftRail.firstChild);
        leftRail.insertBefore(burnManagement, orbit.nextSibling);
      } else {
        leftRail.appendChild(orbit);
        leftRail.appendChild(burnManagement);
      }
    }
    this.combatRoot.classList.toggle('active', !map);
    this.mapRoot.classList.toggle('active', map);
    this.root.classList.toggle('map-ui-active', map);
  }

  // 設定の正本から通知された見せ方を HUD の DOM へ反映する。設定へは書き戻さない。
  public syncRenderStyle(style: RenderStyle): void {
    this.root.dataset['renderStyle'] = style;
  }

  // 本文だけのトーストを durationMs 表示する。kind は通知の意味上の種別。
  public hint(text: string, durationMs?: number, kind?: HintKind): void {
    this.toastBox.hint(text, durationMs, kind);
  }

  // 見出しと本文を持つ HTML のトーストを durationMs 表示する。
  public toast(html: string, durationMs?: number): void {
    this.toastBox.toast(html, durationMs);
  }

  // router から HUD 固有の単発入力を受け取る。
  public handleCommand(commandId: string): void {
    if (commandId === K.wideScreenToggle.code) {
      toggleHudWideScreen(this.root);
      return;
    }
    this.helpPanel.handleCommand(commandId);
  }
}
