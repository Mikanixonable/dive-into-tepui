// 1ランの表示の導出の根: 入力の解釈、表示窓・座標系の錨・カメラの導出、表示物と HUD への同期、
// 描画を所有する。モデル層の根 Game を読み、命令の列へ積み、進行の末尾へ渡す材料を組む。
import * as THREE from 'three/webgpu';
import { SYNC_SECTION, type FrameSections, type SyncSectionId } from './frame-sections';
import { CloudQualityGovernor } from '../render/earth-weather/cloud/cloud-quality-governor';
import { GPU_PASS } from '../render/gpu-timings';
import { CameraSystem } from './camera/camera-system';
import { controlSelectionCommands } from './control-selection-commands';
import { simSpeedCommands } from './dynamic/sim-speed-commands';
import { objectMenuCommands } from './pickable/object-menu-commands';
import { planCommands } from './plan/plan-commands';
import { PlayerMarkers } from './marker/player-markers';
import { isModularShip } from './ship/modular-ship';
import { CelestialMarkers } from './marker/celestial-markers';
import { EquatorNodeManager } from './marker/equator-node-manager';
import { OrbitSlotPresenter } from './navigation/orbit-slot-presenter';
import { NavigationCommand } from './navigation/navigation-command';
import { nextNavigationCommandArrival } from './navigation/navigation-command-arrival';
import { Targeter } from './targeter';
import { PlanDisplay } from './plan/plan-display';
import { PlanGuide } from './plan/plan-guide';
import { DisplayWindowController, timeLabelSettingOf, trajectoryDemandOf } from './display-window-controller';
import { RunEventPresenter, worldSoundCues } from './run-event-presenter';
import { FlashPresenter } from './flash-presenter';
import { FlashEffectsView } from '../render/vfx/flash-effects-view';
import { EntityLineManager } from './entity-line-manager';
import { FactionZoneManager } from './map/faction-zone-manager';
import { Input } from '../input-devices/input';
import { KEY_MAPPING as K } from '../input-devices/key-mapping';
import { TouchControls } from './hud/touch-controls';
import { WorldSfx } from '../audio/sfx/world-sfx';
import { UiSfx } from '../audio/sfx/ui-sfx';
import { CameraView } from '../render/camera/camera-view';
import { ViewManager } from './view/view-manager';
import { CombatFrame } from './view/combat-frame';
import { MapFrame } from './view/map-frame';
import { PlanPath } from './plan/plan-path';
import { NavTargetPresenter } from './nav-target-presenter';
import { AnchorEntities, FrameAnchors } from './frame-anchors';
import { resolveOrbitReference } from './orbit-reference';
import { navTargetCommands } from './viewer/nav-target-commands';
import { viewCommands } from './viewer/view-commands';
import { orbitGuideCommands } from './viewer/orbit-guide-commands';
import { displayTimelineCommands } from './viewer/display-timeline-commands';
import { cameraCommands } from './viewer/camera-commands';
import { entityDisplayCommands } from './viewer/entity-display-commands';
import { ObjectWindows } from './pickable/object-windows';
import { ObjectWindowActions } from './pickable/object-window-actions';
import { ModuleCommands } from './pickable/module-commands';
import { ModuleWindows } from './pickable/module-windows';
import { ShipConstruction } from './ship/ship-construction';
import { ShipConstructionView } from './ship/ship-construction-view';
import type { ShipBlueprintShelf } from './ship/ship-blueprint';
import { ConstructionEntry } from './ship/ship-construction-entry';
import { FrameControls } from './hud/frame/frame-controls';
import { HudPanelPresenter } from './hud/hud-panel-presenter';
import { ViewOptionsControl } from './hud/panels/view-options-control';
import type { ViewOptionsSettings } from './view/view-options-settings';
import { controlledLoopSfx } from './controlled-loop-sfx';
import { UiSoundQueue } from './ui-sound-queue';
import { GameInputPhase } from './game-input-phase';
import type { GameInputSource } from './input/game-input-ports';
import { DisplayPhase, type DisplayPhaseSource } from './display-phase';
import { KillStop } from './kill-stop';
import { ShipAlarms } from './ship-alarms';
import type { GameInputPort } from './input/game-input-router';
import { ConfirmationOverlay } from '../hud-kit/windows/confirmation-overlay';
import { len, sub } from '../math/vec3';
import { WORK_LIGHT_INTENSITY, workLightPlacement } from '../render/pipeline/lighting/work-light-source';
import type { Game } from './game';
import type { PageDevices } from '../run/page-devices';
import type { MarkerSink } from '../marker-kit/marker-sink';
import type { MarkerDeclaration } from '../marker-kit/marker-declaration';
import type { CameraFrame } from '../render/camera/camera-frame';
import type { GraphicsSettingsData } from '../render/graphics-settings';
import type { RenderStyle } from '../render/render-style';
import type { Viewport } from '../render/viewport';
import type { SettingValue } from '../settings/setting-value';
import type { ThemePalette } from '../theme';
import type { PilotControls } from './dynamic/entity/pilot-controls';
import type { TrajectoryDemand } from './dynamic/predictor';
import type { Controllable } from './dynamic/entity/controllable';
import type { CameraFrameSamples } from './viewer/camera-selection';
import type { DisplayWindow } from './display-window-controller';
import type { MapVisibilityPolicy } from './map/visibility-policy';
import type { OrbitReference } from './orbit-reference';
import type { ViewMode } from './view/view-mode';
import type { PerfCounts } from './perf-counts';
import type { LoadingProgress } from './loading-progress';

// 新規開始のブリーフィングを出しておく時間 [ms]。
const BRIEFING_TOAST_MS = 12000;

export class GamePresentation {
  private readonly input: Input;
  private readonly touchControls: TouchControls;
  private readonly worldSfx: WorldSfx;
  private readonly uiSfx: UiSfx;
  // 操作と出来事から出す UI の効果音を、同期まで溜める先。
  private readonly uiSounds = new UiSoundQueue();
  // 操作艦の警報(状態)の評価と「確認済み」の記憶。警報帯・警報灯・警報音・確認キーが読む。
  private readonly alarms = new ShipAlarms();
  // 雲の実効の精細さを決める予算上限の状態機械。フレーム時間と雲の GPU 時間から
  // 段を締める。各天体の雲へは sync ごとに同じ実体を結ぶ。
  private readonly cloudGovernor = new CloudQualityGovernor();
  // ガバナがフレーム時間を測るための、前フレームの同期時刻 [ms]。
  private lastSyncNowMs: number | null = null;
  // 進行が記録した出来事を UI の効果音・通知へ写す読み手。
  private readonly runEventPresenter: RunEventPresenter;
  // 天体系・ステージ・長押しの宣言を1つにまとめて置くマーカー。
  private readonly frameMarkers: MarkerSink;
  private readonly frameDeclarations: MarkerDeclaration[] = [];
  private readonly playerMarkers: PlayerMarkers;
  private readonly celestialMarkers: CelestialMarkers;
  private readonly cameraSystem: CameraSystem;
  // 論理視点を表示値へ写す側。sync が確定させた1フレームぶんの値を cameraFrame が持つ。
  private readonly cameraView = new CameraView();
  private cameraFrame: CameraFrame | null = null;
  // sync が進め、render が描く論理フレームの番号。最初の sync で 0。
  private frame = -1;
  // 操作対象の計画折れ線。計画の表示と、マップの計画の編集・戦闘の噴射ガイドが読む。
  private readonly planPath: PlanPath;
  private readonly planDisplay: PlanDisplay;
  // 直近ノードの実行ガイドのマーカー。
  private readonly planGuide: PlanGuide;
  // このフレームの表示座標系と表示時刻窓。resolveFrame で確定させ、sync が読む。
  private readonly displayWindowController: DisplayWindowController;
  private readonly combatView: CombatFrame;
  private readonly mapView: MapFrame;
  private readonly viewManager: ViewManager;
  private readonly objectWindows: ObjectWindows;
  private readonly moduleWindows: ModuleWindows;
  private readonly shipConstruction: ShipConstruction;
  // 建造セッションの読み取り面から、接続ノード・ガイド・ゴースト・強調・操作音を組む表示導出。
  private readonly shipConstructionView: ShipConstructionView;
  // ドックの直接クリック・Bキー・常設ボタン・プロパティ窓が共有する建造の入口。
  private readonly constructionEntry: ConstructionEntry;
  private readonly confirmation: ConfirmationOverlay;
  // 表示パネル(天体クラス表示トグル+天球グリッドトグル+軌道ガイドタブ)。
  private readonly viewOptions: ViewOptionsControl;
  private readonly targeter: Targeter;
  // 航法ターゲットの解決と、その相対交点・再接近点のマーカー。
  private readonly navTargetPresenter: NavTargetPresenter;
  private readonly frameAnchors: FrameAnchors;
  // 閃光・ガスパフなど、寿命だけで消えていく一過性の見た目。
  private readonly flashPresenter = new FlashPresenter();
  private readonly flashEffectsView: FlashEffectsView;
  private readonly entityLines: EntityLineManager;
  private readonly factionZones: FactionZoneManager;
  private readonly equatorNodes: EquatorNodeManager;
  // 軌道標識の軌道線・位相点マーカー・被選択物をまとめる口。
  private readonly orbitSlots: OrbitSlotPresenter;
  // 航行指令の求解と候補一覧。開いているあいだ時刻バリアを進行へ渡す。
  private readonly navigationCommand: NavigationCommand;
  private readonly frameControls: FrameControls;
  private readonly hudPanels: HudPanelPresenter;
  private readonly inputPhase: GameInputPhase;
  private readonly displayPhase: DisplayPhase;
  // 撃墜・自機喪失の瞬間に世界の時計を短く遅らせる止め(SPEC COMBAT.md「撃墜の止め」)。
  private readonly killStop = new KillStop();

  // ポーズ中か。時間倍率とは独立に時間を止める。
  public get isPaused(): boolean { return this.devices.hud.overlayManager.isGamePaused(); }
  // このフレームの入力の解釈が組んだ操作量。
  public get pilotControls(): PilotControls { return this.inputPhase.pilotControls; }
  // 航行指令の求解中に simTime が越えてはいけない上限。求解窓が開いていなければ null。
  public get simTimeLimit(): number | null { return this.navigationCommand.simTimeLimit; }
  // 進行へ掛ける演出用の世界時計の倍率(撃墜の止め)。時間加速 ×1・非ポーズ・建造中でない
  // ときだけ効く。
  public get worldTimeScale(): number {
    const s = this.game.simSpeedManager;
    if (s.simSpeed !== 1 || this.isPaused || this.shipConstruction.active) return 1;
    return this.killStop.worldTimeScale;
  }

  // 各表示物・入力ハンドラを、互いの依存関係が満たせる順に組んで game へ繋ぐ。viewOptionsSettings は
  // マップ・天球の表示設定と表示パネルのタブの選択、themePalette は選ばれている配色。
  public constructor(
    private readonly game: Game,
    private readonly devices: PageDevices,
    private readonly viewOptionsSettings: ViewOptionsSettings,
    private readonly themePalette: SettingValue<ThemePalette>,
    sections: FrameSections,
    private readonly syncSections: FrameSections<SyncSectionId>,
    blueprints: ShipBlueprintShelf,
  ) {
    const { scene, hud, markers, audioEngine, pauseMenu } = devices;
    const { commands, dynamicSystem, celestialSystem, controlSelection, viewer, activeStage } = game;
    this.worldSfx = new WorldSfx(audioEngine);
    this.uiSfx = new UiSfx(audioEngine);
    this.runEventPresenter = new RunEventPresenter(this.uiSounds, hud);
    this.frameMarkers = markers.createGroup();
    this.playerMarkers = new PlayerMarkers(markers, celestialSystem);
    this.flashEffectsView = new FlashEffectsView(scene.scene);
    this.equatorNodes = new EquatorNodeManager(dynamicSystem, markers, viewOptionsSettings.mapDisplay);
    this.orbitSlots = new OrbitSlotPresenter(
      game.orbitSlots, celestialSystem, celestialSystem.orbitGuide.orbitCatalog,
      markers, scene.scene, () => game.simTime,
    );
    this.celestialMarkers = new CelestialMarkers(markers, celestialSystem);
    hud.beginRun(activeStage.id);
    const entityDisplayPort = entityDisplayCommands(commands, viewer.entityDisplay);
    this.entityLines = new EntityLineManager(dynamicSystem, viewer.entityDisplay);
    this.factionZones = new FactionZoneManager(scene.scene, dynamicSystem, celestialSystem);
    const cameraCommandPort = cameraCommands(commands, viewer.camera);
    const targetCommands = navTargetCommands(commands, viewer.navTarget);
    this.navTargetPresenter = new NavTargetPresenter(
      viewer.navTarget, markers, game.orbitSlots, celestialSystem.orbitGuide.orbitCatalog,
    );
    const anchorEntities = new AnchorEntities(
      dynamicSystem, controlSelection, this.navTargetPresenter, celestialSystem,
    );
    this.cameraSystem = new CameraSystem(
      hud, celestialSystem, viewer.camera, cameraCommandPort, viewer.view, anchorEntities, scene.viewport,
    );
    const timelineCommands = displayTimelineCommands(commands, viewer.displayTimeline);
    this.displayWindowController = new DisplayWindowController(
      hud.mapRoot, hud.panelCollapse, hud.overlayManager,
      celestialSystem, viewer.displayTimeline, timelineCommands,
    );
    this.confirmation = new ConfirmationOverlay(hud.overlayManager);
    this.input = new Input(scene.renderer.domElement);
    // ⚙バッジの押下は、物理 Esc と同じ仮想キーの経路でポーズのポートへ届ける。
    hud.bindPauseBadge(() => this.input.tapKey(K.pauseMenu));
    this.shipConstruction = new ShipConstruction(
      this.input, commands, hud.shipConstructionPanel, hud.overlayManager, this.displayWindowController,
      hud, hud.constructionConfirm, blueprints, game.events,
      (ship, target) => this.cameraSystem.focusConstruction(
        ship.id, target?.radius ?? ship.motion.radius, target?.position,
      ),
      game.activeStage.stageRules.freeRepairAndConstruction,
      (seconds) => {
        // 組立時間だけシミュレーション時間を進める。10 秒を超えるときだけ自動ワープで
        // 進め、短い組立は閉じた後の等倍プレイで時間が経過する。
        if (seconds <= 0) return;
        const target = game.simTime + seconds;
        if (game.simSpeedManager.canAutoWarpTo(target, game.simTime)) {
          simSpeedCommands(commands, game.simSpeedManager).startAutoWarpTo(target, game.simTime);
        }
      },
    );
    this.shipConstructionView = new ShipConstructionView(scene.scene, markers);
    this.constructionEntry = new ConstructionEntry(this.shipConstruction, hud);
    const viewSelectionCommands = viewCommands(commands, viewer.view);
    this.moduleWindows = new ModuleWindows(
      hud, controlSelection, dynamicSystem, new ModuleCommands(commands, controlSelection, dynamicSystem),
      this.constructionEntry,
      this.confirmation,
      () => {
        if (!viewer.view.canSelect('combat')) return false;
        viewSelectionCommands.select('combat');
        return true;
      },
      () => this.objectWindows.close(),
    );
    // 表示パネル。左レールの並びはパネルを足した順で決まるので、同じレールへ足す座標系パネル
    // (FrameControls)より先に組む。
    this.viewOptions = new ViewOptionsControl(
      hud.mapRoot, hud.panelCollapse, viewOptionsSettings,
      viewer.orbitGuide, orbitGuideCommands(commands, viewer.orbitGuide),
    );
    // 参照フレームの基準・回転対象が機体・役割トークンを指すときの解決役。
    this.frameAnchors = new FrameAnchors(celestialSystem, anchorEntities);
    this.frameControls = new FrameControls(
      hud.mapRoot, hud.combatRoot,
      celestialSystem, viewer.camera.map, viewer.camera.combat,
      cameraCommandPort.map, cameraCommandPort.combat, this.cameraSystem,
      viewer.displayTimeline, timelineCommands, hud.overlayManager, this.frameAnchors,
      hud.panelCollapse,
    );
    this.targeter = new Targeter(
      markers, viewer.navTarget, targetCommands, dynamicSystem, celestialSystem.celestialMotions,
    );
    this.planPath = new PlanPath(scene.scene, celestialSystem, this.displayWindowController);
    this.planDisplay = new PlanDisplay(this.planPath, markers, celestialSystem, controlSelection);
    this.planGuide = new PlanGuide(markers);
    this.touchControls = new TouchControls(this.input);
    this.input.onPointerKindChange = (kind) => this.touchControls.setPointerKind(kind);

    const objectWindowActions = new ObjectWindowActions(
      dynamicSystem, celestialSystem,
      viewer.navTarget, this.navTargetPresenter, targetCommands,
      viewer.entityDisplay, entityDisplayPort,
      viewer.camera, viewer.view, () => this.viewManager.activeView, pauseMenu,
      controlSelection, this.frameControls, cameraCommandPort.combat,
      activeStage, this.targeter, this.moduleWindows,
      objectMenuCommands(commands, controlSelection),
      (message) => hud.hint(message),
    );
    // ビューの表示実装は ObjectWindows より後に組む。
    this.objectWindows = new ObjectWindows(
      hud, celestialSystem, viewer.camera, controlSelection,
      this.displayWindowController, objectWindowActions,
    );
    this.combatView = new CombatFrame(
      this.input, this.targeter, this.objectWindows, dynamicSystem,
      this.celestialMarkers, this.touchControls,
      controlSelection, this.planPath, this.planGuide, this.constructionEntry,
    );
    this.mapView = new MapFrame(
      this.input, this.cameraSystem, viewer.camera, this.objectWindows,
      dynamicSystem, this.equatorNodes, celestialSystem,
      this.celestialMarkers, markers, this.targeter,
      this.displayWindowController, this.frameControls,
      this.frameAnchors, controlSelection, controlSelectionCommands(commands, controlSelection),
      game.simSpeedManager, simSpeedCommands(commands, game.simSpeedManager),
      this.planDisplay, this.planPath, planCommands(commands), this.orbitSlots,
      scene.scene, hud, this.uiSounds, this.navTargetPresenter, targetCommands,
      viewOptionsSettings.mapDisplay,
      () => game.activeStage.revealedBodies,
      () => game.activeStage.nextRaidForecast()?.arrivalTime ?? null,
      // 指令は操作対象のプレイヤー艦にしか出せないため、記録を持つ艦はプレイヤー所属に限る。
      () => nextNavigationCommandArrival(
        dynamicSystem.all().filter(isModularShip).map((ship) => ship.plan),
      ),
    );
    this.viewManager = new ViewManager(
      viewer.view, this.touchControls, { combat: this.combatView, map: this.mapView },
    );

    this.navigationCommand = new NavigationCommand(
      commands, celestialSystem, dynamicSystem, controlSelection,
      game.orbitSlots, celestialSystem.orbitGuide.orbitCatalog,
      hud.overlayManager, (message) => hud.hint(message), () => game.simTime,
      this.confirmation, game.simSpeedManager, simSpeedCommands(commands, game.simSpeedManager),
    );
    this.hudPanels = new HudPanelPresenter(
      hud, commands, celestialSystem, dynamicSystem, controlSelection, game.simSpeedManager,
      activeStage, viewer, this.input, this.targeter, this.objectWindows, this.cameraSystem,
      this.navigationCommand, () => this.startConstructionNearest(), () => this.shipConstruction.active,
    );
    this.inputPhase = new GameInputPhase(
      this.gameInputSource(), hud, pauseMenu, this.cameraSystem, this.viewManager, this.targeter,
      this.shipConstruction, this.input, () => this.cameraFrame, sections,
    );
    this.displayPhase = new DisplayPhase(
      this.gameDisplaySource(), this.displayWindowController, this.viewManager, this.frameAnchors, this.cameraSystem,
      this.flashPresenter, this.targeter, this.planDisplay, this.equatorNodes, sections,
    );
  }

  // 最寄りの使用可能ドックから建造を始める。Bキーと艦のステータスパネルの「建造」が共有する。
  private startConstructionNearest(): void {
    const controlled = this.game.activeControllable;
    const camera = this.cameraFrame;
    if (controlled === null || camera === null || !isModularShip(controlled)) return;
    this.constructionEntry.startNearestDock(controlled, camera.viewpoint.position);
  }

  // ランの操作に必要な状態と命令を返す。
  private gameInputSource(): GameInputSource {
    const game = this.game;
    // 入力中に変わる状態は getter で最新値を渡す。
    return {
      commands: game.commands,
      simSpeedManager: game.simSpeedManager,
      view: game.viewer.view,
      get activeControllable() { return game.activeControllable; },
      get stageIsPlaying() { return game.activeStage.isPlaying; },
      startConstruction: () => this.startConstructionNearest(),
      acknowledgeAlarms: () => this.alarms.acknowledge(),
    };
  }

  // 表示の導出が読む、ランの時刻・操作対象・出来事・ターゲットの口。
  private gameDisplaySource(): DisplayPhaseSource {
    const game = this.game;
    return {
      get simTime() { return game.simTime; },
      get activeControllable() { return game.activeControllable; },
      get recentEvents() { return game.events.recent; },
      celestialSystem: game.celestialSystem,
      get navTargetId() { return game.viewer.navTarget.id; },
    };
  }

  // このランが scene・Hud・マーカー装置・window/document/canvas へ足したものを残らず取り除く。
  // 呼んだ後のこのインスタンスは使えない。構築の逆順で辿る — 後から組んだものほど先に組んだものを
  // 参照する。
  public dispose(): void {
    // Hud はこのランより長生きするので、操作対象も操作ハンドラも無い状態を1度宣言してから破棄する。
    this.devices.hud.bindPauseBadge(null);
    this.devices.hud.clearRunPanels();
    this.hudPanels.dispose();
    this.navigationCommand.dispose();
    this.mapView.dispose();
    this.combatView.dispose();
    this.moduleWindows.close();
    this.shipConstruction.dispose();
    this.shipConstructionView.dispose();
    this.confirmation.dispose();
    this.objectWindows.dispose();
    this.worldSfx.dispose();
    this.touchControls.dispose();
    this.input.dispose();
    this.planDisplay.dispose();
    this.factionZones.dispose();
    this.planPath.dispose();
    this.planGuide.dispose();
    this.frameControls.dispose();
    this.cameraSystem.dispose();
    this.viewOptions.dispose();
    this.displayWindowController.dispose();
    this.equatorNodes.dispose();
    this.orbitSlots.dispose();
    this.flashEffectsView.dispose();
    this.targeter.dispose();
    this.navTargetPresenter.dispose();
    this.celestialMarkers.dispose();
    this.playerMarkers.dispose();
    this.frameMarkers.dispose();
  }

  // ランの開始を表示する: 組み立ての間に記録された出来事を音・通知へ写し、新規開始のブリーフィングを出す。
  public presentRunStart(): void {
    this.runEventPresenter.present(this.game.events.recent);
    const briefing = this.game.activeStage.briefing;
    if (briefing !== null) this.devices.hud.toast(briefing, BRIEFING_TOAST_MS);
  }

  // ------------------------------------------------------------ 入力の解釈

  // 生の入力を担当モジュールへ先着順で配り、命令とこのフレームの操作量を組む。dt [s] は進行へ渡す
  // 刻み、nowMs [ms] はフレームの先頭で1度だけ読んだ実時刻。ポーズ中も Esc・ヘルプなどは効かせる。
  public interpretInput(dt: number, nowMs: number, viewport: Viewport): void {
    // 止めの残りは実時間で減る — 進行の出来事を読む前に、前フレームからの時計を進める。
    this.killStop.advance(dt);
    this.inputPhase.interpret(dt, nowMs, viewport);
  }

  // フレームの残りの入力イベントを、ports の優先度順にディスパッチする。
  public routeInput(ports: readonly GameInputPort[]): void { this.inputPhase.routeInput(ports); }

  // ------------------------------------------------ 進行の材料と、進行の後の導出

  // 進行の直後に、ビューの切替とこのフレームの表示窓を確定させ、座標系の錨を表示時刻へ合わせる。
  // ポーズ中も決着後も通す — 決着後も積分は進むので、飛ばすと追従対象がカメラから流れ去る。
  public resolveFrame(): void { this.displayPhase.resolveFrame(); }

  // 座標系の錨が天体を引く時刻 time [s] を差し込む。以降の座標系の変換はすべてこの錨を通す。
  public anchorFrameAt(time: number): void { this.frameAnchors.update(time); }

  // 錨を合わせた時刻での、視点の追従の材料。
  public cameraSamples(): CameraFrameSamples {
    return this.cameraSystem.sampleProgress(this.frameAnchors.bodiesPivot, this.frameAnchors);
  }

  // 一時エフェクト・的通過マーク・計画表示を、進行が記録した出来事と計画から表示時刻で組み直す(R5)。
  public presentProgress(): void {
    const events = this.game.events.recent;
    this.killStop.observe(
      events, this.game.simSpeedManager.simSpeed,
      this.isPaused, this.shipConstruction.active,
    );
    // 自機の被弾(shipStruck は自機側だけが記録する)で視点の揺れを立てる。
    for (const event of events) {
      if (event.body.kind === 'shipStruck') this.cameraSystem.kickHitShake();
    }
    this.displayPhase.presentProgress();
  }

  // 予測と履歴をどこまで計算してほしいかの需要(R4)。
  public trajectoryDemand(): TrajectoryDemand {
    return trajectoryDemandOf(this.displayWindowController.current, this.planDisplay.growableArcs());
  }

  // 予測を伸ばした後の導出: 赤道交点、カメラ、選択候補をこの順に同じ時刻の状態へ更新する。
  // nowMs [ms] はフレームの実時刻。
  public update(nowMs: number, viewport: Viewport): void {
    this.displayPhase.update(nowMs, viewport);
    // 求解中の艦や目標が失われたら航行指令ウィンドウを畳む。
    this.navigationCommand.sync();
  }

  // ------------------------------------------------------------ 導出と同期・描画

  // 確定した表示窓とカメラを表示物へ写す。nowMs はフレームの先頭で1度だけ読んだ実時刻 [ms]。
  public sync(
    graphics: GraphicsSettingsData, style: RenderStyle, viewport: Viewport, nowMs: number,
  ): void {
    const { celestialSystem, dynamicSystem, viewer } = this.game;
    const controlled = this.game.activeControllable;
    const palette = this.themePalette.current;
    const displayWindow = this.displayWindowController.current;
    // 揺れの切り替えはフレームごとに写す — 設定ビューで切った効きが次の被弾から出る。
    this.cameraSystem.hitShakeEnabled = graphics.hitShake;
    this.devices.hud.setConstructionMode(this.shipConstruction.active);
    this.hudPanels.syncViewBadge(
      this.viewManager.current, this.viewManager.selectableViews(), this.viewManager.activeView.pickables,
    );

    // 表示時刻 = 未来ゴーストのスライダーぶん先取りした simTime。
    const { displayTime } = displayWindow;
    const view = this.viewManager.current;
    // 最初にカメラを確定し、後続の同期とマーカー投影が読む行列を揃える。
    this.syncSections.enter(SYNC_SECTION.camera);
    const camera = this.syncCamera(displayWindow, view, viewport, nowMs);
    this.syncSections.exit(SYNC_SECTION.camera);
    this.frame++;
    // 描く対象と選べる対象を同じ判定から出すため、ビューが確定させた可否を読む。
    const visibilityPolicy = this.viewManager.activeView.visibilityPolicy;
    // 3D 軌道線を軌道パネルと同一の基準系で算出する。
    const orbitRef = controlled
      ? resolveOrbitReference(
        viewer.orbitReference.mode, controlled.motion.state.r, celestialSystem.celestialMotions,
        this.navTargetPresenter, dynamicSystem, celestialSystem, controlled.motion.state.t,
      )
      : null;
    // 通過時刻ラベルの設定は、赤道交点と航法ターゲットの両方が同じものを読む。
    const timeLabel = timeLabelSettingOf(displayWindow);
    this.syncWorld(
      graphics, style, nowMs, displayTime, view, controlled, orbitRef, visibilityPolicy, timeLabel, camera,
    );
    this.syncSections.enter(SYNC_SECTION.effects);
    this.syncEffectsAndTargets(
      nowMs, displayTime, view, controlled, visibilityPolicy, timeLabel, palette, camera,
    );
    this.syncSections.switchTo(SYNC_SECTION.effects, SYNC_SECTION.panels);
    this.syncPanelsAndMarkers(
      nowMs, displayWindow, displayTime, view, controlled, orbitRef, visibilityPolicy, palette, camera,
    );
    this.syncSections.exit(SYNC_SECTION.panels);
  }

  // 最初に行う: 後続の sync とマーカー投影がこのフレームのカメラ行列と描画原点を読む。
  private syncCamera(
    displayWindow: DisplayWindow, view: ViewMode, viewport: Viewport, nowMs: number,
  ): CameraFrame {
    const cs = this.cameraSystem;
    const camera = this.cameraView.sync(
      cs.activeViewpoint, cs.clipFovDeg, cs.clipDistance, viewport, cs.zoomActive, cs.focusVelocity,
    );
    this.cameraFrame = camera;
    // 変化量の推定の基準 — 位置は注視点、向きは注視の対象の姿勢(持たなければ恒等)。
    const focusAttitude = cs.focusAttitude;
    this.devices.scene.pipeline.sceneChange.set({
      cameraKey: cs.cameraKey,
      referencePosition: camera.floatingOrigin.RtoThreeV3(camera.viewpoint.lookTarget),
      referenceOrientation: focusAttitude === null
        ? new THREE.Quaternion()
        : new THREE.Quaternion(focusAttitude.x, focusAttitude.y, focusAttitude.z, focusAttitude.w),
    });
    this.viewOptions.setVisible(view === 'map');
    // 天体ラベルの間引きは、この後のマーカー同期が近接判定に読むので先に済ませる。
    this.viewManager.activeView.syncLabels(displayWindow, camera, nowMs);
    return camera;
  }

  // 天体系・動的物体・建造表示・天体由来のマーカーを、同じ表示時刻の状態へ同期する。
  private syncWorld(
    graphics: GraphicsSettingsData, style: RenderStyle, nowMs: number, displayTime: number, view: ViewMode,
    controlled: Controllable | null, orbitRef: OrbitReference | null, visibilityPolicy: MapVisibilityPolicy | null,
    timeLabel: ReturnType<typeof timeLabelSettingOf>, camera: CameraFrame,
  ): void {
    const { celestialSystem, dynamicSystem, viewer } = this.game;
    this.syncSections.enter(SYNC_SECTION.celestial);
    // 雲の品質適応をこのフレームの計測へ更新する。時刻印が取れない環境では予算上限を
    // 働かせない(フットプリント上限だけが効く)。ポーズ・マップ・加速中は窓を進めない —
    // その間のフレーム時間は雲の費用と関係なく歪む。
    const gpu = this.devices.scene.gpu;
    const frameMs = this.lastSyncNowMs === null ? 0 : nowMs - this.lastSyncNowMs;
    this.lastSyncNowMs = nowMs;
    this.cloudGovernor.update(
      frameMs,
      gpu.supported
        ? gpu.msOf(GPU_PASS.cloudSurface) + gpu.msOf(GPU_PASS.cloudAtmosphere)
          + gpu.msOf(GPU_PASS.cloudShadow)
        : null,
      !this.isPaused && view !== 'map' && this.game.simSpeedManager.simSpeed === 1,
      graphics.frameRateCap,
    );
    for (const presentation of celestialSystem.cloudPresentations()) {
      presentation.setQualityGovernor(this.cloudGovernor);
    }
    celestialSystem.sync(
      displayTime, nowMs, camera, view, viewer.camera.map, this.cameraSystem.mapResolvedFocus,
      graphics, style,
      this.viewOptionsSettings.grid.current, viewer.orbitGuide.settings, visibilityPolicy,
    );
    // 本数の警告は、天体系がこのフレームに組んだ軌道ガイド線から出す。
    this.viewOptions.setOrbitGuideLineCount(celestialSystem.orbitGuide.lineCount);
    celestialSystem.bakeClouds(
      this.devices.scene.renderer, displayTime, this.game.simSpeedManager.simSpeed, this.devices.scene.gpu);
    // 建造の読み取り面を確定させてから表示導出へ渡す — 適用済み命令の記録・選択の整合が
    // shipConstruction.sync で更新され、shipConstructionView.sync がそれを読んで強調と音を組む。
    this.syncSections.switchTo(SYNC_SECTION.celestial, SYNC_SECTION.construction);
    this.shipConstruction.sync();
    const construction = this.shipConstructionView.sync(this.shipConstruction, camera, nowMs);
    for (const sound of construction.sounds) this.uiSounds.push(`construction-${sound}`);
    this.syncWorkLight(graphics, camera);
    this.syncSections.switchTo(SYNC_SECTION.construction, SYNC_SECTION.dynamic);
    dynamicSystem.sync(
      displayTime, controlled, camera, style, graphics,
      construction.shipModuleEmphasis,
      this.devices.scene.pipeline.sunLight, this.devices.scene.pipeline.bodyShadow,
      orbitRef,
    );
    // 操作中の艦の軌道軸・ボアサイトは、機体の同期と同じフレームの状態から置く。
    this.syncSections.switchTo(SYNC_SECTION.dynamic, SYNC_SECTION.markers);
    this.playerMarkers.sync(
      controlled !== null && isModularShip(controlled) ? controlled : null, view, camera.project,
      orbitRef?.state ?? null, nowMs,
    );
    this.equatorNodes.sync(
      camera.project, camera.position, this.frameAnchors.bodies, this.frameAnchors.bodiesPivot,
      view === 'map', timeLabel, nowMs,
    );
    // 標識の線は celestialSystem.sync の後・軌道線の右クリック候補(linePickables.refresh)の前に
    // 揃える — 候補は描かれた線の点列を読む。
    this.orbitSlots.sync(
      displayTime, view, camera,
      this.frameAnchors.bodies, this.frameAnchors.bodiesPivot, visibilityPolicy, nowMs,
    );
    this.syncSections.exit(SYNC_SECTION.markers);
  }

  // 建造中だけ、カメラの右上後方へ作業灯を置く。灯距は注視距離(建造で視点寄せに使う
  // 距離と同じ量)に比例し、建造モード以外や設定オフでは強さ 0 で消灯する。
  private syncWorkLight(graphics: GraphicsSettingsData, camera: CameraFrame): void {
    const workLight = this.devices.scene.pipeline.workLight;
    if (!this.shipConstruction.active || !graphics.constructionWorkLight) {
      workLight.setIntensity(0);
      return;
    }
    // 注視距離は ECI・描画座標で同じ尺(フローティング原点は平行移動のみ)。
    const focusDist = len(sub(camera.viewpoint.lookTarget, camera.viewpoint.position));
    const { position, radius } = workLightPlacement(camera.camera, focusDist);
    workLight.set(position, radius, WORK_LIGHT_INTENSITY);
  }

  // このフレームの出来事を通知・音・閃光・対象・航法ターゲットの宣言へ写す。
  private syncEffectsAndTargets(
    nowMs: number, displayTime: number, view: ViewMode, controlled: Controllable | null,
    visibilityPolicy: MapVisibilityPolicy | null, timeLabel: ReturnType<typeof timeLabelSettingOf>,
    palette: ThemePalette, camera: CameraFrame,
  ): void {
    const events = this.game.events.recent;
    this.runEventPresenter.present(events);
    // 警報はこのフレームの操作艦の物理量で組み直してから、警報帯・警報音へ渡す。
    // 警報音は噴射音と同じく、周回が動いている間だけ鳴る。
    this.alarms.update(controlled?.motion.temperature ?? null);
    const runInProgress = !this.isPaused && this.game.activeStage.isPlaying;
    const simSpeed = this.game.simSpeedManager.simSpeed;
    this.worldSfx.sync({
      loops: controlledLoopSfx(controlled, displayTime, runInProgress),
      alarm: runInProgress && this.alarms.unacknowledgedWarning,
      cues: worldSoundCues(events, { nowMs, displayTime, simSpeed }),
    });
    this.uiSfx.sync(this.uiSounds.cues);
    this.uiSounds.clear();
    // ビルボードはこのフレームのカメラ姿勢へ向けるので、cameraView.sync より後に通す。
    this.flashEffectsView.sync(this.flashPresenter.live, camera);
    this.targeter.sync(
      controlled, camera, view, displayTime, visibilityPolicy, this.celestialMarkers.activeLabels, nowMs, palette,
    );
    this.navTargetPresenter.sync(
      camera, view, this.frameAnchors.bodies, this.frameAnchors.bodiesPivot, timeLabel, nowMs,
    );
  }

  // プロパティ・計画・軌道線・ビュー・HUDを同期し、最後にマーカーの重なりを解決する。
  private syncPanelsAndMarkers(
    nowMs: number, displayWindow: DisplayWindow, displayTime: number, view: ViewMode,
    controlled: Controllable | null, orbitRef: OrbitReference | null,
    visibilityPolicy: MapVisibilityPolicy | null, palette: ThemePalette, camera: CameraFrame,
  ): void {
    const { celestialSystem, activeStage } = this.game;
    // 戦闘中に開いたプロパティウィンドウも最新値を表示し続ける必要があるので、ビューに依らず呼ぶ。
    this.objectWindows.sync();
    this.moduleWindows.sync();
    this.planDisplay.sync(camera, view, displayWindow, nowMs);
    this.entityLines.sync(
      controlled, this.targeter.aliveTarget, view, displayWindow, visibilityPolicy, orbitRef,
      camera, this.frameAnchors, celestialSystem, palette,
    );
    this.factionZones.sync(view, controlled, displayWindow, visibilityPolicy, camera, palette);
    // ビュー専用のパネル・表示物と軌道線の右クリック候補。軌道線が今フレーム焼いたサンプルを
    // 読むため、celestialSystem.sync/entityLines.sync の後に置く。
    this.viewManager.activeView.syncPanels(displayWindow, camera, nowMs);
    activeStage.sync(camera, view, displayTime);
    this.hudPanels.sync(view, displayWindow, orbitRef, palette, camera, this.alarms, nowMs);
    this.syncFrameMarkers(nowMs);
    // このフレームのマーカーが出揃った後でなければならないので最後に通す。
    this.devices.markers.resolveOverlaps(view === 'map');
  }

  // 天体系・ステージが組んだ宣言と、長押しのフィードバックを1つの群へまとめて置く。
  private syncFrameMarkers(nowMs: number): void {
    const declarations = this.frameDeclarations;
    declarations.length = 0;
    declarations.push(...this.game.celestialSystem.markerDeclarations);
    declarations.push(...this.game.activeStage.markerDeclarations);
    declarations.push(this.touchControls.longPressDeclaration());
    this.frameMarkers.sync(declarations, nowMs);
  }

  // 直前の sync が確定させたカメラでシェーダを組む。sync を1度も通す前に呼ぶと例外になる。
  public async compile(style: RenderStyle, progress: LoadingProgress): Promise<void> {
    if (this.cameraFrame === null) throw new Error('GamePresentation.compile: sync has not run yet');
    const { scene } = this.devices;
    await scene.pipeline.compile(
      scene.scene,
      this.cameraFrame.camera,
      style,
      (name, done, total) => progress.within(done / total, `シェーダを準備中: ${name}`),
    );
  }

  // このフレームの sync が確定させたカメラで描く。
  public render(style: RenderStyle): void {
    if (this.cameraFrame === null) return;
    this.devices.scene.pipeline.render(this.devices.scene.scene, this.cameraFrame.camera, style, this.frame);
  }

  // 表示生成処理から得られる計測値。
  public perfCounts(): Pick<PerfCounts,
    'planArcs' | 'view' | 'mapItems' | 'mapLabels' | 'displayDurationSec' | 'cloudQuality'
  > {
    // 雲の実効の精細さは、雲が見えている天体のものを優先して出す。
    const clouds = this.game.celestialSystem.cloudPresentations();
    const cloudPresentation = clouds.find((p) => p.cloudsVisible) ?? clouds[0] ?? null;
    return {
      ...this.planDisplay.perfCounts(),
      ...this.viewManager.activeView.perfCounts(),
      displayDurationSec: this.displayWindowController.current.duration,
      cloudQuality: cloudPresentation?.cloudQuality ?? null,
    };
  }
}
