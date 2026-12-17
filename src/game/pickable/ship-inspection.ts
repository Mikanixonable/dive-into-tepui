import type { CelestialBodies } from '../celestial/celestial-bodies';
import type { ControlSelection } from '../control-selection';
import type { OrbitingObject } from '../dynamic/entity/orbiting-object';
import type { ViewMode } from '../view/view-mode';
import type { MarkerVisibility } from '../../marker-kit/marker-sink';
import type { PropertyWindowOpener } from './property-window-opener';
import type { InspectedObject } from './inspected-object';
import type { PresentationStageAuthoring } from '../presentation-ports';
import type { MenuItem } from '../../hud-kit/windows/context-menu';
import type { MenuAction } from '../menu-actions';
import type { PropertyRow } from '../../hud-kit/windows/property-window-content';
import type { ModularShip } from '../ship/modular-ship';
import { strongestAttractor } from '../../physics/attractor';
import { apsisAltitudes } from '../../physics/elements';
import { fmtDist, fmtEnergy, fmtPercent, fmtTime } from '../../hud-kit/format';
import { fmtAmmoStatus } from '../hud/ammo-view-model';
import { MenuCommon } from '../menu-actions';
import { LUNAR_MINING_RATE_KG_PER_HOUR, MOON_DEPOT_BASE_ID } from '../lunar-mining';
import { orbitRows } from './orbit-rows';
import { ENTITY_GLYPH } from '../marker/marker-identity';
import type { GroupedMarkerItem } from '../marker/grouped-markers';
import { baseMarkerSvg, shipMarkerSvg } from '../marker/marker-shapes';
import type { ShipModuleInstance } from '../ship/ship-module-instance';
import type { RepairProgress } from '../ship/ship-repair';
import type { PlanExecutionMode } from '../plan/plan';
import type { KinematicState } from '../../physics/kinematic-state';
import type { Vec3 } from '../../math/vec3';
import type { MapVisibility } from '../map/visibility-policy';

const ROLE_LABEL = { ship: '船', base: '基地', material: '物資' } as const;

// 修理の進行行の値。進んでいれば残り HP・推定残り時間・残り費用、素材不足なら停止中を示す。
function repairProgressValue(progress: RepairProgress): string {
  const remaining = `残り ${Math.ceil(progress.missingHp)} HP`;
  const cost = `修理費 ${Math.round(progress.cost).toLocaleString()} 素材`;
  return progress.stalled
    ? `素材不足で停止中 · ${remaining} · ${cost}`
    : `修理中 · ${remaining} · あと ${fmtTime(progress.seconds)} · ${cost}`;
}

// モジュール船の表示・一覧・検査面をゲーム状態から分離する adapter。
export class ShipInspection implements InspectedObject {
  public constructor(private readonly ship: ModularShip) {}

  public get id(): string { return this.ship.id; }
  public get name(): string { return this.ship.name; }
  public get gone(): boolean { return !this.ship.motion.alive; }
  public get orbitState(): KinematicState { return this.ship.motion.state; }
  public get glyph(): string { return this.ship.capabilities.role === 'base' ? ENTITY_GLYPH.base : ENTITY_GLYPH.ship; }
  public get glyphSvg(): string { return this.ship.capabilities.role === 'base' ? baseMarkerSvg() : shipMarkerSvg(true); }
  public get listSection(): 'player' | 'base' { return this.ship.capabilities.role === 'base' ? 'base' : 'player'; }
  public get pickerGenre(): '自艦' | '基地' { return this.ship.capabilities.role === 'base' ? '基地' : '自艦'; }
  public readonly hiddenBehindBodies = true;
  public get onlyInFocusedSystem(): boolean { return this.ship.capabilities.role !== 'base'; }
  public get modules(): readonly ShipModuleInstance[] { return this.ship.assembly.modules; }
  public hasModule(moduleId: string): boolean { return this.ship.assembly.module(moduleId) !== null; }
  public readonly rename = (name: string): void => { this.ship.rename(name); };
  // マップでこの船が選ばれたとき、その位置にプロパティ窓を開く。
  public readonly onMapSelect = (windows: PropertyWindowOpener, x: number, y: number): void => {
    windows.openProperties(this, x, y);
  };
  public readonly onMapFocus = (selection: ControlSelection): void => selection.select(this.ship);

  // 現在の位置・速度から船の群マーカー用データを返す。
  public markerItem(viewerPos: Parameters<ModularShip['markerItem']>[0], pos: Parameters<ModularShip['markerItem']>[1],
    vel: Parameters<ModularShip['markerItem']>[2], view: ViewMode, isActive: boolean): GroupedMarkerItem {
    return this.ship.markerItem(viewerPos, pos, vel, view, isActive);
  }
  public posAt(displayTime: number): Vec3 | null { return this.ship.motion.stateAt(displayTime)?.r ?? null; }
  public shownOnMap(markers: MarkerVisibility): boolean { return markers.shows(this.ship.markerKey); }
  // 指定位置の船体が ray と交差するか判定する。
  public hitBodyByRay(ray: Parameters<ModularShip['hitBodyByRay']>[0], pos: Parameters<ModularShip['hitBodyByRay']>[1]): boolean {
    return this.ship.hitBodyByRay(ray, pos);
  }
  // 種別と操作対象に応じた船のマップ表示条件を返す。
  public mapVisibility(
    policy: Parameters<ModularShip['mapVisibility']>[0], viewer: OrbitingObject | null,
  ): MapVisibility {
    return this.ship.mapVisibility(policy, viewer);
  }
  public listCounted(): boolean { return false; }
  // 札と検索の行へ添える補助表示。役割・HP・近点高度(PE)を並べる。
  public listDetail(celestialBodies: CelestialBodies): string {
    const center = strongestAttractor(this.ship.motion.state.r, celestialBodies.celestialMotions, this.ship.motion.state.t);
    const elements = this.ship.motion.orbitalElementsAround(center, this.ship.motion.state.t);
    const pe = elements ? fmtDist(apsisAltitudes(elements).pe) : '—';
    return `${ROLE_LABEL[this.ship.capabilities.role]} · HP ${Math.round(this.ship.hp)}/${Math.round(this.ship.maxHp)} · PE ${pe}`;
  }
  public listSearchText(celestialBodies: CelestialBodies): string { return this.listDetail(celestialBodies); }
  // メニュー項目。操作対象かどうかで、操作対象の切替・軌跡線・削除の出し方が変わる。
  public menuItems(
    _bodies: CelestialBodies, viewer: OrbitingObject | null, navTargetId: string | null,
    trajectoryLineShown: boolean,
  ): readonly MenuItem<MenuAction>[] {
    const active = this.ship === viewer;
    // 操作対象では軌跡線トグルと削除を出さず、操作対象の解除を出す。
    return [
      MenuCommon.target(navTargetId === this.ship.id),
      { label: `軌道計画の実行: ${planExecutionLabel(this.ship.planExecution)}`, act: 'planExecCycle', keepOpen: true },
      active ? { label: '操作対象を解除', act: 'deactivate' } : { label: '操作対象にする', act: 'activate' },
      MenuCommon.focus(),
      ...(active ? [] : [MenuCommon.trajectoryLine(trajectoryLineShown)]),
      MenuCommon.duplicate(),
      ...(active ? [] : [{ label: '削除', act: 'delete' as const }]),
      MenuCommon.cancel(),
    ];
  }
  // 選択・計画・配置に関する船のメニュー操作を適用する。
  public runMenu(act: MenuAction, selection: ControlSelection, authoring: PresentationStageAuthoring | null): void {
    if (act === 'activate') selection.select(this.ship);
    else if (act === 'deactivate') selection.release(this.ship);
    else if (act === 'planExecCycle') {
      const index = PLAN_EXECUTION_MODES.indexOf(this.ship.planExecution);
      const nextMode = PLAN_EXECUTION_MODES[(index + 1) % PLAN_EXECUTION_MODES.length];
      if (nextMode !== undefined) this.ship.setPlanExecution(nextMode);
    } else if (act === 'duplicate') authoring?.openObjectPlacerForDuplicate(this.ship.mapKind, this.ship.motion.state);
    else if (act === 'delete') selection.remove(this.ship);
  }
  // プロパティ窓の行。接舷部の状態を先に集め、艦の状態・弾薬・軌道の行を並べる。
  public propertyRows(
    bodies: CelestialBodies, viewer: OrbitingObject | null, simTime: number,
  ): readonly PropertyRow[] {
    // 接舷部ごとの接続状態の行。
    const dockRows: PropertyRow[] = this.ship.assembly.modules
      .filter(module => module.kind === 'dock' || module.kind === 'docking_port')
      .map(module => ({
        key: `dock-${module.id}`,
        label: `接舷部 ${module.id}`,
        value: module.hp <= 0 ? '全損' : this.ship.assembly.isPortConnected(module.id) ? '接続中' : '空き',
        collapsible: true,
      }));
    // 修理中の行。ジョブが無いか直すところが無ければ出さない。
    const repair = this.ship.repairProgress();
    const repairRow: PropertyRow[] = repair === null ? [] : [{
      key: 'repair', label: '修理', value: repairProgressValue(repair), presentation: 'major',
    }];
    return [
      { key: 'role', label: '役割', value: ROLE_LABEL[this.ship.capabilities.role] },
      { key: 'operated', label: '操作対象か', value: this.ship === viewer ? 'はい' : 'いいえ', collapsible: true },
      { key: 'follow', label: '計画実行', value: planExecutionLabel(this.ship.planExecution), collapsible: true },
      {
        key: 'hp', label: 'HULL',
        value: `${fmtPercent(this.ship.hp / Math.max(1, this.ship.maxHp))} · ${Math.floor(this.ship.hp)} / ${this.ship.maxHp}`,
        presentation: 'hero',
      },
      {
        key: 'temp', label: '温度', value: `${this.ship.motion.temperature.toFixed(0)} K`,
        presentation: 'major',
      },
      { key: 'power', label: '電力', value: fmtEnergy(this.ship.motion.power.chargeJ), presentation: 'major' },
      {
        key: 'ammo', label: '弾薬', value: fmtAmmoStatus(this.ship.ammo, this.ship.reloadTimer),
        presentation: 'major',
      },
      {
        key: 'carriedMaterial', label: '積載素材',
        value: `${this.ship.carriedMaterialKg.toLocaleString()} kg`,
        presentation: 'major',
      },
      ...(this.ship.capabilities.role === 'base' ? [{
        key: 'stockpile', label: '備蓄',
        value: `${this.ship.stockpileAmount.toLocaleString()} kg`,
        presentation: 'major',
      } as const] : []),
      ...(this.ship.id === MOON_DEPOT_BASE_ID
        || this.ship.connections.hasDockedVessel(MOON_DEPOT_BASE_ID) ? [{
        key: 'mining', label: '採掘',
        value: `+${LUNAR_MINING_RATE_KG_PER_HOUR} kg/h`,
        presentation: 'major',
      } as const] : []),
      ...repairRow,
      ...dockRows,
      ...orbitRows(this.ship, bodies, simTime),
    ];
  }
}

export const PLAN_EXECUTION_MODES: readonly PlanExecutionMode[] = ['none', 'autopilot', 'instant'];
const PLAN_EXECUTION_LABELS: Record<PlanExecutionMode, string> = {
  none: 'なし', autopilot: '自動操縦', instant: '理想実行',
};

export function planExecutionLabel(mode: PlanExecutionMode): string {
  return PLAN_EXECUTION_LABELS[mode];
}
