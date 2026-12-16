// 提示が読む狭い面（ポート）の集まり。面の型は葉に置けるものだけで組み、
// 受け手が使うメンバだけを持つ。
import type { KeyBinding } from '../input-devices/key-mapping';
import type { ProjectFn } from '../math/projection';
import type { Vec3 } from '../math/vec3';
import type { CelestialBody, OrbitingCelestialBody } from '../physics/celestial-body';
import type { KinematicState } from '../physics/kinematic-state';
import type { CatalogSystemId } from '../physics/orbit-catalog';
import type { Viewport } from '../render/viewport';
import type { CelestialBodies } from './celestial/celestial-bodies';
import type { CombatTarget } from './dynamic/entity/combat-target';
import type { DynamicEntity } from './dynamic/entity/dynamic-entity';
import type { DynamicEntityKind, FormationRole } from './dynamic/entity/entity-kind';
import type { OrbitingObject } from './dynamic/entity/orbiting-object';
import type { GroupedMarkerItem } from './marker/grouped-markers';
import type { PowerSystem } from './player/power';
import type { CoolingDump } from './player/cooling-dump';
import type { RadiatorSystem } from './player/radiator';
import type { ViewMode } from './view/view-mode';
import type { FocusTarget } from './viewer/focus-target';
import type { OrbitReferenceSelection } from './viewer/orbit-reference-selection';
import type { RaidForecastSummary } from './raid-forecast';

// 提示からキー操作を送る面。送るのはキー割り当てだけ。
export interface PresentationInput {
  /** 割り当てられたキーを押す。 */
  tapKey(key: KeyBinding): void;
}

// 提示する段の読み取り面。識別名・敵数・撃破数と、計画実行と建造の入口。
export interface PresentationStage {
  readonly stageClass: { readonly selectLabel: string };
  readonly enemiesAppeared: number;
  readonly scoreCounter: { readonly kills: number };
  readonly executesPlans: boolean;
  readonly authoring: PresentationStageAuthoring | null;
  // 襲撃・増援の予報の要約。到達時刻と種別。予報が無ければ null。
  nextRaidForecast(): RaidForecastSummary | null;
}

// 時間加速の読み取りと操作の面。倍率・自動ワープの残りと、段の切り替え。
export interface PresentationSimSpeed {
  readonly simSpeed: number;
  // 自動ワープ中かどうか。
  readonly isAutoWarping: boolean;
  estimatedRealSecondsToWarpEnd(simTime: number): number | null;
  remainingSimulationSeconds(simTime: number): number | null;
  setSpeed(speed: number): void;
  shift(step: -1 | 1): void;
  startAutoWarpTo(time: number, simTime: number): boolean;
  cancelAutoWarp(): void;
  toggleAutoWarpToNextEvent(
    firstNode: KinematicState | null, stageEventTime: number | null,
    navigationCommandTime: number | null, simTime: number,
  ): void;
}

// ビューの選択を切り替える面。指定のビューへの切り替えと戦闘/マップの往復。
export interface PresentationViewSelection {
  select(view: ViewMode): boolean;
  toggle(): void;
}

// 視点の選択を読む面。ビュー・航法ターゲット・軌道基準・戦闘カメラの追従。
export interface PresentationViewer {
  readonly view: PresentationViewSelection;
  readonly navTarget: { readonly id: string | null; readonly name: string | null };
  readonly orbitReference: OrbitReferenceSelection;
  readonly camera: {
    readonly combat: { readonly rotationFollow: { readonly kind: string } | null };
  };
}

// カメラの注視を読む面。現在の注視対象と、マップの注視点の位置。
export interface PresentationCameraSystem {
  readonly activeFocus: FocusTarget;
  readonly mapResolvedFocus: Vec3;
}

// 表示窓の読み取り面。表示時刻・元期・表示期間。
export interface PresentationDisplayWindow {
  readonly simTime: number;
  readonly epochUnixSec: number;
  readonly duration: number;
}

// 航行指令の窓を開く面。対象の id と表示名で開く。
export interface PresentationNavigationCommand {
  open(targetId: string | null, name: string): void;
}

// 物体窓を開く面。敵とターゲットの窓。
export interface PresentationObjectWindows {
  openEnemy(id: string, clientX: number, clientY: number): void;
  openTarget(clientX: number, clientY: number): void;
}

// 搭載部品の読み取り面。識別子・種別・残 HP・参照する定義の識別子。
export interface PresentationShipModule {
  readonly id: string;
  readonly kind: string;
  readonly hp: number;
  readonly definitionId: string;
}

// 艦の読み取り面。操縦可否と、搭載部品の一覧。
export interface PresentationShip {
  readonly id: string;
  readonly capabilities: { readonly controllable: boolean; readonly averageMuzzleVelocity: number };
  readonly assembly: {
    readonly modules: readonly PresentationShipModule[];
    definition(moduleId: string): { readonly name: string } | null;
  };
}

// 艦の運動のうち提示が読む部分。動圧と、展開物の展開状態と冷却ダンプ。
export interface PresentationShipMotion {
  readonly aero: { readonly qdyn: number };
  readonly power: PowerSystem;
  readonly radiator: RadiatorSystem;
  readonly coolingDump: CoolingDump;
}

// 燃焼管理パネルの各行が持つ段の状態の識別子。表示名への写像はパネル側が持つ。
export type BurnModuleState = 'connected' | 'destroyed' | 'fuel-empty' | 'burning' | 'stopped';

// 燃焼管理パネルへ渡す、ゲーム状態から分離された表示モデル。
export interface PresentationBurnManagement {
  // 現在接続されているブースター段数。
  readonly stageCount: number;
  // 接続中の段を含めた総質量 [kg]。
  readonly totalMass: number;
  // booster module 全体の現在燃料 [kg]。
  readonly activeFuel: number;
  // booster module 全体の最大燃料 [kg]。
  readonly activeFuelMax: number;
  // 燃焼状態の識別子(表示名への写像はパネル側が持つ)。
  readonly burnState: string;
  // 状態の aria-label に使う短い説明。
  readonly burnStateDescription?: string;
  readonly modules: readonly {
    readonly id: string;
    readonly kind: 'booster' | 'decoupler';
    readonly state: BurnModuleState;
  }[];
}

// 艦の RCS 燃料と燃焼管理の読み取り面。
export interface PresentationShipSystems {
  readonly motion: PresentationShipMotion;
  readonly totalRcsFuel: number;
  readonly totalMaxRcsFuel: number;
  burnManagementViewModel(): PresentationBurnManagement | null;
}

// mapKind が player/base の個体は ModularShip で、艦の面を持つ。player/base を立てるのは
// ModularShip の構築と更新だけなので、種別での判定は instanceof と同じ意味になる。
export function isPresentationShip(
  entity: { readonly mapKind: DynamicEntityKind | null },
): entity is DynamicEntity & PresentationShip & PresentationShipSystems {
  return entity.mapKind === 'player' || entity.mapKind === 'base';
}

// ステージが艦へ行う操作の面。基地への燃料補給と、瞬間ノードの実行に要るものだけ。
export interface PresentationStageShip {
  refuelFuel(amount: number): number;
  readonly totalMaxFuel: number;
  refuelRcsFuel(amount: number): number;
  readonly totalMaxRcsFuel: number;
  readonly instantNodeTime: number | null;
  executeInstantNodesUpTo(simTime: number): void;
}

// mapKind が player/base の個体は ModularShip で、ステージの操作の面を持つ。
export function isPresentationStageShip(
  entity: { readonly mapKind: DynamicEntityKind | null },
): entity is DynamicEntity & PresentationStageShip {
  return entity.mapKind === 'player' || entity.mapKind === 'base';
}

// 敵の読み取り面。所属するウェーブの番号。ウェーブに属さない敵は null。
export interface PresentationEnemy {
  readonly waveId: number | null;
}

// ステージへ渡す敵の面。登録に要る個体としての顔と、撃破の記録に要る陣形での役割、
// 撃破ドロップの素材量の元になる全モジュールの最大 HP の合計。
export interface PresentationStageEnemy extends DynamicEntity {
  readonly formationRole: FormationRole | null;
  readonly totalModuleMaxHp: number;
}

// mapKind が enemy の個体は Enemy で、戦闘対象の面と敵の面を持つ。enemy を立てるのは
// Enemy の宣言だけなので、種別での判定は instanceof と同じ意味になる。
export function isPresentationEnemy(
  entity: { readonly mapKind: DynamicEntityKind | null },
): entity is CombatTarget & PresentationEnemy {
  return entity.mapKind === 'enemy';
}

// 天体1体の提示用の面。運動と、地表テクスチャの有無。
export interface PresentationCelestialEntity {
  readonly motion: CelestialBody;
  readonly view: { readonly surfaceTextureUrl: string | null };
}

// 天体系の提示用の面。表示名・天体の索引・系の物理を、構築の全体から切り離して読む。
export interface PresentationCelestialSystem extends CelestialBodies {
  find(id: string): PresentationCelestialEntity | null;
  entityOf(id: string): PresentationCelestialEntity;
}

// 公転している天体の面。主天体を必ず持ち、公転面に従う回転基準系を提供する。
export interface PresentationOrbitingCelestialBody extends OrbitingCelestialBody {
  readonly primary: CelestialBody;
}

// 天体が公転しているかを、公転面の口と主天体の有無で判定する。公転運動の具象型だけが
// その口を持つため、この判定は instanceof と同じ意味になる。
export function isOrbitingCelestialBody(body: CelestialBody): body is PresentationOrbitingCelestialBody {
  return body.primary !== null && 'orbitFrameRotationAt' in body && 'orbitNormalAt' in body;
}

// 物体配置が読む個体一覧の面。配置上限の隻数と現在時刻だけ。
export interface PresentationObjectPlacementRoster {
  readonly simTime: number;
  all(): readonly { readonly mapKind: DynamicEntityKind | null }[];
}

// 物体配置が記録する出来事の面。配置の成否に関わる 3 件だけ。
export interface PresentationObjectPlacementEvents {
  record(event:
    | { readonly kind: 'orbitNotDuplicable' }
    | { readonly kind: 'shipPlacementLimitReached'; readonly limit: number }
    | { readonly kind: 'objectPlacementRejected'; readonly reason: string }): void;
}

// 軌道ガイド線1本の、当たり判定が読む面。族の識別子は使わない。
export interface PresentationOrbitGuideLine {
  readonly key: string;
  readonly system: CatalogSystemId | null;
  readonly point: string | null;
  readonly points: readonly Vec3[];
}

// 軌道線の当たり判定が天体系から読む面。参照軌道・ガイド線の点列と、副天体の主天体。
export interface PresentationOrbitLineCelestial {
  referenceOrbitSamples(count: number): readonly {
    readonly id: string;
    readonly points: readonly Vec3[];
  }[];
  orbitGuideSamples(count: number): readonly PresentationOrbitGuideLine[];
  entityOf(id: string): {
    readonly motion: { readonly primary: { readonly id: string } | null };
  };
}

// 動的個体の一覧を読む面。提示が要るのは全個体だけ。
export interface PresentationDynamicSystem {
  all(): readonly DynamicEntity[];
}

// 生存中の標的を読む面。提示が要るのは生存中の対象だけ。
export interface PresentationTargeter {
  readonly aliveTarget: CombatTarget | null;
}

// 照準キーによるターゲット選定の面。選定要求が立っていれば照準中心に最も近い対象を選ぶ。
export interface PresentationTargetSelection {
  handleTargetSelect(viewer: OrbitingObject, project: ProjectFn, viewport: Viewport): void;
}

// 隠れたマーカーの一覧を読む面。マップの天体ラベルへ差し替える材料。
export interface PresentationHiddenMarkers {
  readonly hiddenMarkerItems: readonly GroupedMarkerItem[];
}

// 天体ラベルの面。出しているラベルをすべて畳む。
export interface PresentationCelestialLabels {
  hideLabels(nowMs: number): void;
}

// マップでの物体配置の面。配置窓と複製の開始。
export interface PresentationStageAuthoring {
  openObjectPlacer(focusId?: string | null): void;
  openObjectPlacerForDuplicate(entityKind: DynamicEntityKind, state: KinematicState): void;
}

// 計画の編集面。通過時刻への加速と、その時刻へのノード追加。
export interface PresentationPlanEditor {
  warpTo(t: number): void;
  addNodeAt(t: number): void;
}

// 航法ターゲットの読み取り面。対象の id。
export interface PresentationNavTarget {
  readonly id: string | null;
}

// 航法ターゲットの選択を切り替える面。
export interface PresentationNavTargetCommands {
  toggle(id: string, name: string): void;
}

// 実体ごとの表示設定を読む面。予測線・過去線の有無。
export interface PresentationEntityDisplay {
  showsTrajectoryLine(id: string): boolean;
}

// 実体ごとの表示設定を切り替える面。
export interface PresentationEntityDisplayCommands {
  toggleTrajectoryLine(id: string): void;
}

// マップのカメラの注視を読む面。
export interface PresentationMapCamera {
  readonly map: { readonly focus: FocusTarget };
}

// 現在のビューを読む面。
export interface PresentationView {
  readonly current: ViewMode;
}

// カメラの注視を移す面。
export interface PresentationFocusCameraCommands {
  setFocus(target: FocusTarget): void;
}

// 一時停止メニューの開閉面。
export interface PresentationPauseMenu {
  toggle(force?: boolean): void;
}

// 搭載部品の窓を開く面。艦と部品の指定で開く。
export interface PresentationModuleWindows {
  open(ship: PresentationShip, moduleId: string, clientX: number, clientY: number): void;
  openAtDefault(ship: PresentationShip, moduleId: string): void;
}
