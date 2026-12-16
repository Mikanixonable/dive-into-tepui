// マップビュー専用のフレーム処理と遷移フック(ViewFrame の具象)。
import { MapPicking } from '../pickable/map-picking';
import type { Input } from '../../input-devices/input';
import type { HudLayers } from '../hud/hud-layers';
import type { Notifier } from '../../hud-kit/notifier';
import type { CelestialBodies } from '../celestial/celestial-bodies';
import type { EntityRoster } from '../dynamic/entity-registry';
import type { ObjectPickable } from '../pickable/object-pickable';
import { ObjectPickables } from '../pickable/object-pickable-set';
import { LinePickables } from '../pickable/line-pickable-set';
import type { ObjectWindows } from '../pickable/object-windows';
import type { MapVisibilityPolicy } from '../map/visibility-policy';
import type { CelestialMarkers } from '../marker/celestial-markers';
import type { MarkerVisibility } from '../../marker-kit/marker-sink';
import type { PresentationHiddenMarkers, PresentationOrbitLineCelestial } from '../presentation-ports';
import type { EquatorNodeManager } from '../marker/equator-node-manager';
import type { NavTargetPresenter } from '../nav-target-presenter';
import type { NavTargetCommands } from '../viewer/nav-target-commands';
import { PlanEditor } from '../plan/plan-editor';
import type { PlanCommands } from '../plan/plan-commands';
import type { PlanDisplay } from '../plan/plan-display';
import type { PlanPath } from '../plan/plan-path';
import type { SimSpeedCommands } from '../dynamic/sim-speed-commands';
import type { SimSpeedManager } from '../dynamic/sim-speed-manager';
import type * as THREE from 'three/webgpu';
import type { ControlSelection } from '../control-selection';
import type { ControlSelectionCommands } from '../control-selection-commands';
import type { DisplayWindow, DisplayWindowController } from '../display-window-controller';
import type { FrameControls } from '../hud/frame/frame-controls';
import type { FrameAnchors } from '../frame-anchors';
import type { MapDisplayToggles } from '../map/display-toggles';
import type { SettingValue } from '../../settings/setting-value';
import type { CameraFrame } from '../../render/camera/camera-frame';
import type { ViewFrame } from './view-frame';
import type { PerfCounts } from '../perf-counts';
import type { Vec3 } from '../../math/vec3';
import type { MapCameraSource } from '../viewer/camera-selection';
import type { UiSoundQueue } from '../ui-sound-queue';
import type { OrbitSlotPresenter } from '../navigation/orbit-slot-presenter';

interface CameraPositionSource {
  readonly activeCameraPos: Vec3;
}

export class MapFrame implements ViewFrame {
  private readonly picking: MapPicking;
  public readonly planEditor: PlanEditor;
  private readonly objectPickables: ObjectPickables;
  private readonly linePickables: LinePickables;

  // マップ専用の編集口・候補列・クリックの当て先は、受け取った材料からここで組んで持つ。
  public constructor(
    private readonly input: Input,
    private readonly cameraPresentation: CameraPositionSource,
    private readonly camera: MapCameraSource,
    private readonly objectWindows: ObjectWindows,
    roster: EntityRoster,
    equatorNodes: EquatorNodeManager,
    celestialBodies: CelestialBodies & PresentationOrbitLineCelestial,
    private readonly celestialMarkers: CelestialMarkers,
    markers: MarkerVisibility,
    private readonly targeter: PresentationHiddenMarkers,
    private readonly displayWindowController: DisplayWindowController,
    private readonly frameControls: FrameControls,
    private readonly frameAnchors: FrameAnchors,
    private readonly controlSelection: ControlSelection,
    controlSelectionCommands: ControlSelectionCommands,
    simSpeedManager: SimSpeedManager,
    simSpeedCommands: SimSpeedCommands,
    planDisplay: PlanDisplay,
    planPath: PlanPath,
    planCommands: PlanCommands,
    orbitSlotPresenter: OrbitSlotPresenter,
    scene: THREE.Scene,
    hud: HudLayers & Notifier,
    uiSounds: UiSoundQueue,
    navTargetPresenter: NavTargetPresenter,
    navTargetCommands: NavTargetCommands,
    private readonly mapDisplay: SettingValue<MapDisplayToggles>,
    // いま遊んでいるランで解放されている天体の id。ランが変わると新しい値を返す。
    private readonly revealedBodies: () => readonly string[],
    // 襲撃・増援の到達時刻。予報が無ければ null。
    private readonly nextRaidEventTime: () => number | null,
    // 航行指令の到着予定時刻のうち最も早いもの。指令が無ければ null。
    private readonly nextNavigationCommandTime: () => number | null,
  ) {
    // 軌道計画の編集口。
    this.planEditor = new PlanEditor(
      hud, uiSounds, simSpeedManager, simSpeedCommands, celestialBodies, scene, controlSelection,
      displayWindowController, frameControls, planPath, planCommands, this.nextRaidEventTime,
      this.nextNavigationCommandTime,
    );
    // 被選択物・軌道線の候補列と、それらへクリックを当てる先。
    this.objectPickables = new ObjectPickables(
      controlSelection, roster, celestialBodies, navTargetPresenter, camera,
      celestialMarkers, planDisplay, frameAnchors, equatorNodes, orbitSlotPresenter,
    );
    this.linePickables = new LinePickables(roster, celestialBodies, orbitSlotPresenter);
    this.picking = new MapPicking(
      hud, camera, roster, celestialBodies, markers,
      navTargetPresenter, navTargetCommands, frameControls, this.objectPickables, this.linePickables, objectWindows,
      controlSelectionCommands, displayWindowController,
    );
  }

  public get pickables(): readonly ObjectPickable[] { return this.objectPickables.pickables; }
  public get visibilityPolicy(): MapVisibilityPolicy | null { return this.objectPickables.visibilityPolicy; }

  // マップの候補列の長さと、表示中の天体ラベル数。
  public perfCounts(): Pick<PerfCounts, 'view' | 'mapItems' | 'mapLabels'> {
    return {
      view: 'map',
      mapItems: this.objectPickables.pickables.length,
      mapLabels: this.celestialMarkers.shownLabelCount,
    };
  }

  // ノード未選択で始める。
  public onEnter(): void {
    this.planEditor.selectedNodeIdx = null;
  }

  // 開いたままの編集 UI とメニューを畳み、マップで組んだ選択候補・可視性ポリシー・
  // 軌道線候補を空へ戻す。
  public onLeave(): void {
    this.planEditor.onMapClosed();
    this.planEditor.closeMenu();
    this.objectWindows.close();
    this.picking.close();
    this.objectPickables.clear();
    this.linePickables.clear();
  }

  // 計画キーと Δv 編集の単発入力 commandId を実行する。
  public handleCommand(commandId: string): void {
    this.planEditor.handleCommand(commandId);
  }

  // Δv 編集の継続入力を編集セッションへ伝達（ディスパッチ）する。
  public updateActions(dt: number): void {
    this.planEditor.updateActions(this.input, dt);
  }

  // クリック・右クリック入力を、ノード編集と被選択物・軌道線・空域のメニューへ先着順にルーティングする。
  public handlePointer(camera: CameraFrame): void {
    this.picking.handleRightClick(this.input, camera);
    this.picking.handleLeftClick(this.input, camera);
    this.picking.handleDoubleClick(this.input, camera);
    this.planEditor.handleMapPointer(this.input);
    this.picking.handleLineRightClick(this.input, camera);
    this.picking.handleEmptySpaceRightClick(this.input);
  }

  // 選択候補と可視性ポリシーを組み、時刻に追従する操作パネルを更新する。
  public update(displayWindow: DisplayWindow): void {
    this.objectPickables.refresh(
      displayWindow, this.mapDisplay.current, this.cameraPresentation.activeCameraPos,
      new Set(this.revealedBodies()),
    );
    this.displayWindowController.dropStaleRotatingFrame(displayWindow.displayTime, this.frameAnchors);
    this.planEditor.update();
  }

  // 天体ラベルの間引きと表示。
  public syncLabels(displayWindow: DisplayWindow, camera: CameraFrame, nowMs: number): void {
    const visibilityPolicy = this.visibilityPolicy;
    if (visibilityPolicy === null) { this.celestialMarkers.hideLabels(nowMs); return; }
    this.celestialMarkers.syncLabels(
      camera.project, camera.position, displayWindow.displayTime, visibilityPolicy, nowMs,
    );
  }

  // マップ専用の表示物を、このフレームの表示窓とカメラへ揃える。
  public syncPanels(displayWindow: DisplayWindow, camera: CameraFrame, nowMs: number): void {
    // 編集 UI と常設パネル
    this.planEditor.sync(this.camera.map.distance, camera.floatingOrigin);
    this.displayWindowController.sync(this.controlSelection.current);
    this.picking.sync(displayWindow.displayTime, this.controlSelection.current);
    this.frameControls.sync(
      this.objectPickables.pickables, camera.position, displayWindow.displayTime,
    );
    // 天体ラベルのサブ行と、軌道線の右クリック候補
    this.celestialMarkers.syncSubLabels(
      this.targeter.hiddenMarkerItems, displayWindow.displayTime,
      camera.project, camera.position, nowMs,
    );
    this.linePickables.refresh();
  }

  // 編集 UI とクリックの当て先を片付ける。
  public dispose(): void {
    this.planEditor.dispose();
    this.picking.dispose();
  }
}
