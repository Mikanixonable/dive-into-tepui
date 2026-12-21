// モジュール船 entity の船体・操縦・戦闘・接舷・分離・直列化のライフサイクルを所有する。
import type * as THREE from 'three/webgpu';
import { clamp } from '../../math/scalar';
import type { ViewMode } from '../view/view-mode';
import { deserializeAttitude, type Attitude } from '../../physics/attitude';
import { qFromBasis } from '../../math/quat';
import { deserializeKinematicState, kinematicState, type KinematicState } from '../../physics/kinematic-state';
import { add, v3, type Vec3 } from '../../math/vec3';
import { CombatShipEntity } from '../dynamic/entity/combat-ship-entity';
import type { DynamicEntityKind } from '../dynamic/entity/entity-kind';
import type { DynamicEntity, SerializedDynamicEntityFields } from '../dynamic/entity/dynamic-entity';
import type { EntityRegistry } from '../dynamic/entity-registry';
import { generateRandomName } from '../random-name';
import { Throttle, type SerializedThrottle } from '../player/throttle';
import { BeltController } from '../player/belt-controller';
import { CoolingDump } from '../player/cooling-dump';
import { PowerSystem } from '../player/power';
import { RadiatorSystem } from '../player/radiator';
import { FireControl, type SerializedFireControl } from '../player/fire-control';
import type { AmmoLoad, AmmoTotals } from '../player/gun-magazine';
import { AltitudeAlarm, type SerializedAltitudeAlarm } from '../player/altitude-alarm';
import {
  ModularShipDynamicView, type ModularShipRenderSource,
} from '../../render/dynamic/ship/modular-ship-dynamic-view';
import type { DynamicViewFrame } from '../../render/dynamic/dynamic-view';
import type { OrbitReference } from '../orbit-reference';
import type { SerializedRadiatorSystem } from '../player/radiator';
import type { SerializedPowerSystem } from '../player/power';
import type { SerializedBeltController } from '../player/belt-controller';

import { Plan, type PlanExecutionMode } from '../plan/plan';
import type { SerializedPlan } from '../plan/plan';
import { ShipAutopilot, type SerializedShipAutopilot } from './ship-autopilot';
import type { GroupedMarkerItem } from '../marker/grouped-markers';
import type { Controllable } from '../dynamic/entity/controllable';
import type { PilotCommand, PilotControls } from '../dynamic/entity/pilot-controls';
import {
  ModularShipMotion, type ModularShipMotionReactions, type ModularShipMotionSystems,
} from './modular-ship-motion';
import { modularShipMarkerItem } from './modular-ship-markers';
import { ModularShipBoosters } from './modular-ship-boosters';
import { modularShipRenderSource } from './modular-ship-render-source';
import type { DynamicMotionThermal } from '../dynamic/dynamic-motion-thermal';
import type { PresentationBurnManagement } from '../presentation-ports';
import { ShipInspection } from '../pickable/ship-inspection';
import { PlayerEffects } from '../player/player-effects';
import { ModularShipReactions } from './modular-ship-reactions';
import { createDefaultCombatPreset } from './ship-presets';
import type { ShipAssembly } from './ship-assembly';
import { ShipCapabilities } from './ship-capabilities';
import { shipPhysicsShape } from './ship-physics-shape';
import type { ControlSelection } from '../control-selection';
import {
  deserializeDockedVessels, deserializeShipAssembly, serializeShipAssembly,
  type SerializedCollisionGrace, type SerializedDockedVessel, type SerializedShipAssembly,
} from './ship-assembly-serialization';
import {
  ModularShipConnectionOperations, type DockedVesselRecord,
} from './modular-ship-connection-operations';
import type { RepairProgress } from './ship-repair';
import type { CelestialBodies } from '../celestial/celestial-bodies';
import type { StageOutcome } from '../stages/stage-outcome';
import type { StageRules } from '../stages/stage-rules';

const HULL_START_TEMP = 273; // 初期機体温度 [K]

// 給弾ベルトの節点数。たわみ物理の鎖の長さと、表示するリンクメッシュの本数を揃える。
const BELT_MAX_VISIBLE = 18;

// 新規配置するモジュール船の初期値。省略した項目は既定値で組み、
// assembly 未指定なら既定戦闘船、state 未指定なら原点近傍の静止状態で配置する。
export interface ModularShipInit {
  readonly name?: string;
  readonly state?: KinematicState;
  readonly id?: string;
  // 各砲へ積む初期積載。省けば各砲が開始時の積載で載る。
  readonly ammo?: AmmoLoad;
  readonly assembly?: ShipAssembly;
  readonly att?: Attitude;
  readonly operatingCockpitId?: string | null;
}

export interface SerializedModularShip extends SerializedDynamicEntityFields {
  readonly kind: 'ship';
  readonly name: string;
  readonly assembly: SerializedShipAssembly;
  readonly dockedVessels: readonly SerializedDockedVessel[];
  readonly collisionGrace: readonly SerializedCollisionGrace[];
  readonly operatingCockpitId: string | null;
  readonly fire: SerializedFireControl;
  readonly thermal: DynamicMotionThermal;
  readonly radiator: SerializedRadiatorSystem;
  readonly power: SerializedPowerSystem;
  readonly belt: SerializedBeltController;
  readonly coolingDump?: boolean;
  readonly throttle: SerializedThrottle;
  readonly altitudeAlarm: SerializedAltitudeAlarm;
  readonly plan: SerializedPlan | null;
  readonly planExecution: PlanExecutionMode;
  readonly autopilot?: SerializedShipAutopilot;
  readonly fineAttitude: boolean;
  // 積載中の素材量 [kg]。欠けた記録は 0 で読む。
  readonly carriedMaterialKg?: number;
}

// コンストラクタが受ける解決済みの部品一式。新規配置の既定値補完も記録の解釈も
// create / deserialize が済ませ、コンストラクタは新規か復元かで分岐しない。
interface ModularShipParts {
  readonly name: string;
  readonly id: string;
  readonly assembly: ShipAssembly;
  readonly state: KinematicState;
  readonly att: Attitude;
  readonly operatingCockpitId: string | null;
  readonly motionSystems: ModularShipMotionSystems;
  readonly throttle: Throttle;
  readonly plan: Plan;
  readonly planExecution: PlanExecutionMode;
  readonly fineAttitude: boolean;
  readonly altitudeAlarm: AltitudeAlarm;
  readonly dockedVessels: readonly (readonly [string, DockedVesselRecord])[];
  readonly collisionGrace: readonly (readonly [string, number])[];
  // 自動操縦と射撃は艦自身を host として要るので、部品そのものではなく組む手続きで受ける。
  makeAutopilot(host: ModularShip): ShipAutopilot;
  makeFire(host: ModularShip): FireControl;
}

// モジュール船の操縦・射撃・ブースター・接触帰結・保存を合成する entity。
export class ModularShip extends CombatShipEntity implements Controllable {
  public static readonly kind = 'ship';
  public static spawnGate(): null { return null; }
  private _mapKind: DynamicEntityKind = 'player';
  private _showsEquatorNodesAlways = false;
  public override readonly controllable = true;
  public override readonly pickable = true;
  public readonly inspection = new ShipInspection(this);
  public readonly objectPickable = this.inspection;
  // 除去の前に注視・操作対象の参照を次の艦へ引き継ぐ必要があるので、所有者側に回収させる。
  public override readonly reclaimedByOwner = true;

  public declare readonly motion: ModularShipMotion;
  public readonly assembly: ShipAssembly;
  public readonly capabilities: ShipCapabilities;
  public readonly connections: ModularShipConnectionOperations;
  public readonly throttle: Throttle;
  public readonly fire: FireControl;
  public readonly altitudeAlarm: AltitudeAlarm;
  private readonly effects: PlayerEffects;
  private readonly reactions: ModularShipReactions;
  private readonly boosters: ModularShipBoosters;
  private readonly registry: EntityRegistry;
  // この艦自身のマニューバ計画。
  public readonly plan: Plan;
  private _planExecution: PlanExecutionMode;
  // 計画ノードを有限燃焼で実行する自動操縦。planExecution==='autopilot' のときだけ動く。
  public readonly autopilot: ShipAutopilot;

  private _fineAttitude: boolean;

  public override get mapKind(): DynamicEntityKind { return this._mapKind; }
  public override get showsEquatorNodesAlways(): boolean { return this._showsEquatorNodesAlways; }

  public get totalTorque(): number { return this.capabilities.totalTorque; }
  public get totalThrust(): number { return this.capabilities.totalThrust; }
  // 健全な主推進器の燃料消費率の合計 [unit/s]。
  public get totalFuelConsumptionRate(): number {
    return this.capabilities.totals.mainFuelConsumptionRate;
  }
  // 健全な RCS モジュールの燃料消費率の合計 [unit/s]。
  public get rcsFuelConsumptionRate(): number {
    return this.capabilities.modules('rcs', true).reduce(
      (sum, module) => sum + (this.assembly.definition(module.id)?.abilities.fuelConsumptionRate ?? 0), 0,
    );
  }
  // 主推進燃料の残量と容量 [unit]。RCS 燃料は totalRcsFuel/totalMaxRcsFuel。
  public get totalFuel(): number { return this.capabilities.fuel('main'); }
  public get totalMaxFuel(): number { return this.capabilities.maxFuel('main'); }
  public get totalRcsFuel(): number { return this.capabilities.fuel('rcs'); }
  public get totalMaxRcsFuel(): number { return this.capabilities.maxFuel('rcs'); }
  // 主推進燃料を amount だけ消費し、消費できた割合(0..1)を返す。amount <= 0 なら 1。
  // 消費した分だけ噴射冷却が効く(motion.consumeMainFuel)。
  public consumeFuel(amount: number): number {
    if (amount <= 0) return 1;
    return this.motion.consumeMainFuel(amount) / amount;
  }
  // 主推進燃料を amount だけ補給し、実際に入った量を返す。
  public refuelFuel(amount: number): number {
    const added = this.capabilities.refuel('main', amount);
    if (added > 0) this.motion.synchronizeAssembly();
    return added;
  }
  // RCS 燃料を amount だけ消費し、消費できた割合(0..1)を返す。amount <= 0 なら 1。
  public consumeRcsFuel(amount: number): number {
    if (amount <= 0) return 1;
    const consumed = this.capabilities.consumeFuel('rcs', amount);
    if (consumed > 0) this.motion.synchronizeAssembly();
    return consumed / amount;
  }
  // RCS 燃料を amount だけ補給し、実際に入った量を返す。
  public refuelRcsFuel(amount: number): number {
    const added = this.capabilities.refuel('rcs', amount);
    if (added > 0) this.motion.synchronizeAssembly();
    return added;
  }
  public get totalCoolingRate(): number { return this.capabilities.totalCoolingRate; }
  public get totalPowerGeneration(): number { return this.capabilities.totalPowerGeneration; }
  public get weaponDamage(): number { return this.capabilities.weaponDamage; }
  public get averageMuzzleVelocity(): number { return this.capabilities.averageMuzzleVelocity; }

  // placement に新しいモジュール船を置く。省略された項目は既定値で補ってから組む。
  public static create(
    placement: ModularShipInit, registry: EntityRegistry, scene: THREE.Scene,
  ): ModularShip {
    const assembly = placement.assembly ?? createDefaultCombatPreset();
    const physics = shipPhysicsShape(assembly);
    if (physics === null) throw new Error('default modular ship preset is empty');
    const name = placement.name ?? generateRandomName('player');
    const state = placement.state ?? kinematicState<'eci'>(0, v3(1, 0, 0), v3(0, 1, 0));
    const ship = new ModularShip(registry, scene, {
      name,
      id: registry.idAllocators.entity.next(placement.id ?? name),
      assembly,
      state,
      att: placement.att === undefined
        ? ModularShip.progradeAttitude(state, physics.mass.inertia)
        : { ...placement.att, inertia: physics.mass.inertia },
      operatingCockpitId: placement.operatingCockpitId ?? null,
      motionSystems: {
        temperature: HULL_START_TEMP,
        belt: BeltController.create(BELT_MAX_VISIBLE),
        power: new PowerSystem(undefined, undefined, undefined, assembly),
        coolingDump: new CoolingDump(),
      },
      throttle: new Throttle(),
      plan: Plan.create(),
      planExecution: 'instant',
      fineAttitude: false,
      altitudeAlarm: new AltitudeAlarm(registry.events),
      dockedVessels: [],
      collisionGrace: [],
      makeAutopilot: host => new ShipAutopilot(host),
      makeFire: host => FireControl.create(host, registry, scene),
    });
    // 配置で積載を指定された艦は、各砲へその積載を積む。
    if (placement.ammo !== undefined) ship.fire.loadAll(placement.ammo);
    return ship;
  }

  // 直列化したモジュール船を復元する。記録の解釈はここで済ませ、欠けた項目は
  // 新規配置と同じ既定値で補う。
  public static deserialize(
    serialized: SerializedModularShip, registry: EntityRegistry, scene: THREE.Scene,
  ): ModularShip {
    const assembly = deserializeShipAssembly(serialized.assembly);
    const physics = shipPhysicsShape(assembly);
    if (physics === null) throw new Error('default modular ship preset is empty');
    const name = serialized.name || serialized.id;
    const state = deserializeKinematicState(serialized);
    const ship = new ModularShip(registry, scene, {
      name,
      id: registry.idAllocators.entity.next(serialized.id ?? name),
      assembly,
      state,
      att: deserializeAttitude(serialized, physics.mass.inertia),
      operatingCockpitId: serialized.operatingCockpitId ?? null,
      motionSystems: {
        temperature: serialized.thermal.temperature ?? HULL_START_TEMP,
        belt: serialized.belt
          ? BeltController.deserialize(serialized.belt)
          : BeltController.create(BELT_MAX_VISIBLE),
        radiatorPanels: serialized.radiator === undefined
          ? undefined
          : RadiatorSystem.deserializePanels(serialized.radiator),
        power: serialized.power
          ? PowerSystem.deserialize(serialized.power, assembly)
          : new PowerSystem(undefined, undefined, undefined, assembly),
        carriedMaterialKg: serialized.carriedMaterialKg,
        coolingDump: CoolingDump.deserialize(serialized.coolingDump ?? false),
      },
      throttle: serialized.throttle ? Throttle.deserialize(serialized.throttle) : new Throttle(),
      plan: serialized.plan ? Plan.deserialize(serialized.plan) : Plan.create(),
      planExecution: serialized.planExecution ?? 'instant',
      fineAttitude: serialized.fineAttitude ?? false,
      altitudeAlarm: serialized.altitudeAlarm
        ? AltitudeAlarm.deserialize(serialized.altitudeAlarm, registry.events)
        : new AltitudeAlarm(registry.events),
      dockedVessels: deserializeDockedVessels(serialized.dockedVessels, assembly).map(record => [
        record.connectionId,
        {
          id: record.id, name: record.name,
          ...(record.stockpileOwnerId === undefined
            ? {} : { stockpileOwnerId: record.stockpileOwnerId }),
        },
      ] as const),
      // 復元時刻までに切れる衝突猶予は捨てる。
      collisionGrace: serialized.collisionGrace
        .filter(grace => typeof grace.otherId === 'string'
          && Number.isFinite(grace.until) && grace.until > state.t)
        .map(grace => [grace.otherId, grace.until] as const),
      makeAutopilot: host => (serialized.autopilot
        ? ShipAutopilot.deserialize(serialized.autopilot, host)
        : new ShipAutopilot(host)),
      makeFire: host => (serialized.fire
        ? FireControl.deserialize(serialized.fire, host, registry, scene)
        : FireControl.create(host, registry, scene)),
    });
    if (serialized.plan) {
      const dropped = Plan.droppedNodeCount(serialized.plan);
      if (dropped > 0) registry.events.record({ kind: 'planNodesDropped', ship: ship.name, count: dropped });
    }
    return ship;
  }

  // 解決済みの部品一式から艦を組む。
  private constructor(
    registry: EntityRegistry,
    scene: THREE.Scene,
    parts: ModularShipParts,
  ) {
    const { assembly, state } = parts;
    // 接触帰結は motion が持つ反応契約経由で届くが、reactions 本体は motion より後に組めるので、
    // 呼ばれた時点で解決する遅延参照にする。
    let reactionHandler: ModularShipReactions | null = null;
    // 遅延参照を解決する。まだ組めていなければ失敗にする。
    const requiredReactions = (): ModularShipReactions => {
      if (reactionHandler === null) throw new Error('modular ship reactions are not initialized');
      return reactionHandler;
    };
    const reactions = (owner: ModularShip): ModularShipMotionReactions => ({
      roundsInMagazine: () => owner.fire.beltGun?.rounds ?? 0,
      magsLeft: () => owner.fire.beltGun?.mags ?? 0,
      thrustAcceleration: () => owner.motion.thrust ?? v3(),
      radiatorWear: () => owner.radiatorWear(),
      totalCoolingRate: () => owner.totalCoolingRate,
      totalPowerGeneration: () => owner.totalPowerGeneration,
      updateAltitudeAlarm: (dt, position, body, pivot) => (
        owner.altitudeAlarm.update(dt, position, body, pivot)
      ),
      receiveEntityContact: (other, contact, services) => requiredReactions().receiveEntityContact(other, contact, services),
      receiveRadiatorContact: (side, other, contact, services) => (
        requiredReactions().receiveRadiatorContact(side, other, contact, services)
      ),
      receiveSurfaceContact: (body, contact, services) => (
        requiredReactions().receiveSurfaceContact(body, contact, services)
      ),
      receiveStructuralLoss: services => requiredReactions().receiveStructuralLoss(services),
      receiveBurnUp: services => requiredReactions().receiveBurnUp(services),
      nextAutopilotEventTime: (_self, simTime) => owner.autopilot.nextEventTime(simTime),
      stepAutopilot: (_self, dt, attractors, pivot) => owner.autopilot.step(dt, attractors, pivot),
      autopilotMaxStep: () => owner.autopilot.maxStepDuration(),
    });
    // entity の基底へ、assembly を物理形状として運ぶ motion と表示資源を渡す。
    super(
      parts.name,
      assembly.maxHp,
      owner => new ModularShipMotion(
        assembly,
        state,
        parts.att,
        reactions(owner as ModularShip),
        parts.motionSystems,
      ),
      new ModularShipDynamicView(scene, parts.id, BELT_MAX_VISIBLE),
      parts.id,
    );
    // assembly と、その周りに組む能力・接触帰結・接続系の協力者。
    this.assembly = assembly;
    this.capabilities = new ShipCapabilities(assembly, parts.operatingCockpitId);
    this._mapKind = assembly.role === 'base' ? 'base' : 'player';
    this._showsEquatorNodesAlways = assembly.role === 'base';
    this.setHealth(assembly.totalHp, assembly.maxHp);
    this.registry = registry;
    this.throttle = parts.throttle;
    this.effects = new PlayerEffects(registry);
    this.reactions = new ModularShipReactions({
      motion: this.motion,
      assembly: this.assembly,
      effects: this.effects,
      shipId: this.id,
      syncAfterDamage: () => this.syncAssemblyIntegrity(),
    });
    reactionHandler = this.reactions;
    this.boosters = new ModularShipBoosters(this);
    const thisShipName = (): string => this.name;
    this.connections = new ModularShipConnectionOperations({
      ship: this,
      id: this.id,
      get name(): string { return thisShipName(); },
      scene,
      assembly: this.assembly,
      capabilities: this.capabilities,
      motion: this.motion,
      registry,
      createShip: (next, nextRegistry) => ModularShip.create(next, nextRegistry, scene),
      clearTransientCommands: () => this.clearTransientCommands(),
      syncAssemblyDerivedState: () => this.syncAssemblyIntegrity(),
    }, parts.dockedVessels, parts.collisionGrace);
    // 計画・操縦・射撃系の部品。
    this.plan = parts.plan;
    this._planExecution = parts.planExecution;
    this.autopilot = parts.makeAutopilot(this);
    this._fineAttitude = parts.fineAttitude;
    this.fire = parts.makeFire(this);
    this.altitudeAlarm = parts.altitudeAlarm;
  }

  // state の速度方向を機首、位置方向を上として姿勢を組む。
  private static progradeAttitude(state: KinematicState, inertia: Vec3): Attitude {
    return {
      q: qFromBasis(state.v, state.r),
      w: v3(),
      inertia,
    };
  }

  public get planExecution(): PlanExecutionMode { return this._planExecution; }
  public get fineAttitude(): boolean { return this._fineAttitude; }

  // 健全なコックピットを持ち操縦できるか(自動操縦の許可条件)。
  public get healthyCockpit(): boolean { return this.capabilities.controllable; }

  // 主推進燃料 1 unit あたりの質量 [kg/unit](自動操縦が燃焼時間へ換算する)。
  public mainFuelMassPerUnit(): number { return this.capabilities.fuelMassPerUnit('main'); }

  // 計画ノードの実行方式(instant か autopilot か)を切り替える。
  public setPlanExecution(mode: PlanExecutionMode): void { this._planExecution = mode; }

  // instant モードのときだけ、次に実行される計画ノードの時刻 [s]。それ以外は null。
  public get instantNodeTime(): number | null {
    return this._planExecution === 'instant' ? this.plan.firstNode()?.t ?? null : null;
  }

  // instant モードで simTime までに来た計画ノードを消費し、最後のノードの状態へ運動を飛ばす。
  public executeInstantNodesUpTo(simTime: number): void {
    if (this._planExecution !== 'instant') return;
    const due = this.plan.nodes.filter(node => node.t <= simTime);
    const reached = due[due.length - 1];
    if (reached === undefined) return;
    this.plan.consumeNodesUpTo(simTime, reached);
    this.motion.reset(reached);
  }

  // dt 秒ぶんの回復量(HP = dt)を、健全な module の欠けた分へ先頭から順に配る。
  private hpRegen(dt: number): void {
    let remaining = Math.max(0, dt);
    for (const module of this.assembly.modules) {
      if (remaining <= 0 || module.hp <= 0) continue;
      const maxHp = this.assembly.definition(module.id)?.maxHp ?? module.hp;
      const repaired = clamp(maxHp - module.hp, 0, remaining);
      if (repaired > 0) this.assembly.setHp(module.id, module.hp + repaired);
      remaining -= repaired;
    }
    this.setHealth(this.assembly.totalHp);
  }

  // -------------------------------------------------------- 移動/射撃 状態
  // 健全な砲を合わせた弾薬と、リロードの残り [s]。
  public get ammo(): AmmoTotals { return this.fire.ammo; }
  public get reloadTimer(): number { return this.fire.reloadRemaining; }

  // 展開操作状態を module ID に反映する。配列順ではなくモジュールIDに基づいて継続状態を対応付ける。
  private syncModuleDeployments(): void {
    this.motion.power.syncAssembly(this.assembly);
    this.motion.radiator.syncAssembly(this.assembly);
    for (const module of this.assembly.modules) {
      if (module.kind === 'solar_panel') this.assembly.setDeployment(module.id, this.motion.power.deployOf(module.id));
      if (module.kind === 'radiator') this.assembly.setDeployment(module.id, this.motion.radiator.deployOf(module.id));
    }
  }

  // booster module の点火状態を切り替え、切替後の状態を返す。booster でなければ失敗にする。
  public toggleBoosterIgnition(moduleId: string): boolean {
    return this.boosters.toggleIgnition(moduleId);
  }

  // 接舷・分離・修理は接続 identity と衝突猶予を持つ専用所有者へ渡す。
  public dock(
    other: ModularShip, localPortId: string, otherPortId: string,
    selection: ControlSelection,
  ): ModularShip {
    return this.connections.dock(other, localPortId, otherPortId, selection);
  }

  // portId が関わる接舷接続を切り離し、外側の部分を新しい船として返す。
  public undock(portId: string, registry: EntityRegistry): ModularShip {
    return this.connections.undock(portId, registry);
  }

  // portId の接舷接続で繋がる両側の修理を始める。修理はドック接続中にシミュレーション時間で進む。
  public repairAtDock(portId: string): void {
    this.connections.repairAtDock(portId);
  }

  // 進行中のドック修理の進捗。ジョブが無いか、直すところが残っていなければ null。
  public repairProgress(): RepairProgress | null {
    return this.connections.repairProgress();
  }

  // 展開目標とモジュールの展開状態を、同じ操作で更新する。
  public setModuleDeployment(moduleId: string, deployed: boolean): void {
    const module = this.assembly.module(moduleId);
    if (module === null || (module.kind !== 'radiator' && module.kind !== 'solar_panel')) return;
    const sameKind = this.assembly.modules.filter(candidate => candidate.kind === module.kind);
    const side = sameKind.findIndex(candidate => candidate.id === moduleId) === 0 ? 'up' : 'down';
    if (module.kind === 'radiator') this.motion.radiator.setDeployed(side, deployed);
    else this.motion.power.setDeployed(side, deployed);
    this.assembly.setDeployment(moduleId, deployed ? 1 : 0);
  }

  // assembly を直接編集する建造系の操作後に、質量特性・耐久値・能力・表示上の役割を一括更新する。
  public synchronizeAssemblyState(): void {
    if (this.assembly.size === 0) {
      this.motion.kill();
      return;
    }
    this.motion.synchronizeAssembly();
    this.connections.syncAssemblyDerivedState();
  }

  // 耐久値の合計・操縦基準・表示上の役割を、assembly の現在値へ揃え直す。
  private syncAssemblyIntegrity(): void {
    this.setHealth(this.assembly.totalHp, this.assembly.maxHp);
    this.capabilities.reconcileOperatingCockpit();
    this.syncDerivedRole();
  }

  // assembly の役割(ship/base/material)から mapKind と表示設定を導き直す。
  private syncDerivedRole(): void {
    this._mapKind = this.capabilities.role === 'base' ? 'base' : 'player';
    this._showsEquatorNodesAlways = this.capabilities.role === 'base';
  }

  // デカプラーの切断も同じ接続所有者へ渡す。
  public decouple(decouplerId: string, registry: EntityRegistry): ModularShip {
    return this.connections.decouple(decouplerId, registry);
  }

  // 衝突猶予の再適用も同じ接続所有者へ渡す。
  public applyCollisionGrace(ships: readonly ModularShip[]): void {
    this.connections.applyCollisionGrace(ships);
  }

  // ブースターとデカプラーがある艦の燃焼管理表示を組み立てる。
  public burnManagementViewModel(): PresentationBurnManagement | null {
    return this.boosters.burnManagementViewModel();
  }

  // 弾薬ピックアップで得たマグ数を加算する。
  public onPickup(mags: number): void {
    this.fire.onPickup(mags);
  }

  // 1フレーム分の操縦入力と booster 燃焼を処理し、非操作艦の連続指令を畳む。
  public updateControls(
    requestedControls: PilotControls | null, dt: number, simDt: number,
    activeStage: StageOutcome, stageRules: StageRules, celestialBodies: CelestialBodies,
  ): void {
    const controls = this.capabilities.controllable ? requestedControls : null;
    if (stageRules.selfRepair) this.hpRegen(dt);
    // ドック修理のジョブは、コックピットを失った船も含め、毎フレームのシミュレーション時間で進める。
    this.connections.advanceRepair(simDt, stageRules.freeRepairAndConstruction);
    this.syncModuleDeployments();
    const boosterThrust = this.boosters.step(simDt);
    // 自動操縦は操作艦・非操作艦とも毎フレーム進める。手動の噴射・回転入力は中断として扱う。
    if (controls !== null && (controls.thrust.size > 0 || controls.rotation.size > 0)) {
      this.autopilot.interrupt();
    }
    this.autopilot.updateFrame(this.motion.state.t, celestialBodies, true, boosterThrust);
    if (controls === null) {
      this.clearTransientCommands();
      this.motion.setThrust(boosterThrust);
      return;
    }
    this.updateTorque(controls, dt, simDt);

    this.fire.updateFireState(simDt, controls, activeStage, celestialBodies);

    this.throttle.updateThrustLatches(controls);
    this.throttle.updateThrustState(controls, this.motion.controlAttitude, simDt, this);
    const rcsThrust = this.throttle.thrust;
    this.motion.setThrust(rcsThrust && boosterThrust
      ? add(rcsThrust, boosterThrust)
      : rcsThrust ?? boosterThrust);
  }

  // 次のフレームへ持ち越してはならない連続指令(推力・トルク・射撃)を畳む。角速度による
  // coast はそのまま続く。
  public clearTransientCommands(): void {
    this.motion.setThrust(null);
    this.motion.setTorque(v3());
    this.throttle.clearTransientState();
    this.fire.stopFiring();
  }

  // 姿勢微調整モードの ON/OFF を切り替える。
  private toggleFineAttitude(): void {
    this._fineAttitude = !this._fineAttitude;
    this.registry.events.record({ kind: 'fineAttitudeToggled', on: this._fineAttitude });
  }

  // 1回きりの操縦命令を受け付け、命令ごとに担当の装備へ振り分ける。
  public handleCommand(command: PilotCommand): void {
    const events = this.registry.events;
    // 命令種別ごとに担当の装備へ振り分ける網羅的な分岐。
    switch (command.kind) {
      case 'thrustLatchToggle': this.throttle.toggleThrustLatch(command.direction); return;
      case 'rcsDampToggle': this.throttle.toggleRcsDamp(events); return;
      case 'progradeReset': this.throttle.enableProgradeReset(events); return;
      case 'fineAttitudeToggle': this.toggleFineAttitude(); return;
      case 'progradeHoldToggle': this.throttle.toggleProgradeHold(events); return;
      case 'throttleLow': this.throttle.setThrottlePreset(0, events); return;
      case 'throttleMid': this.throttle.setThrottlePreset(1, events); return;
      case 'throttleHigh': this.throttle.setThrottlePreset(2, events); return;
      case 'throttleMax': this.throttle.setThrottlePreset(3, events); return;
      case 'radiatorDeployLeft': this.motion.radiator.toggle('up'); return;
      case 'radiatorDeployRight': this.motion.radiator.toggle('down'); return;
      case 'solarDeployLeft': this.motion.power.toggle('up'); return;
      case 'solarDeployRight': this.motion.power.toggle('down'); return;
      case 'reload': this.fire.manualReload(); return;
    }
  }

  // 放熱板 module の残 HP から module ID ごとの損耗率を組む。パーツが欠けている module は全損扱い。
  private radiatorWear(): Readonly<Record<string, number>> {
    const wear: Record<string, number> = {};
    for (const module of this.capabilities.modules('radiator')) {
      const maxHp = this.assembly.definition(module.id)?.maxHp ?? 0;
      wear[module.id] = maxHp > 0 ? 1 - module.hp / maxHp : 1;
    }
    return wear;
  }

  // 入力から機体座標系トルクを求めて Motion へ反映し、角速度をクランプする。
  private updateTorque(controls: PilotControls, dt: number, simDt: number): void {
    // 発砲中は姿勢微調整と同じ操作精度になる
    const fine = this.fineAttitude || this.fire.isFiring;
    this.throttle.updateTorque(
      this.motion.controlAttitude,
      this.motion.state.r,
      this.motion.state.v,
      controls,
      fine,
      dt,
      simDt,
      this,
      this.registry.events,
    );
    this.motion.setTorque(this.throttle.torque);
  }

  // dispose の多重実行を防ぐ状態。
  private disposed: boolean = false;

  // 画面マーカーと被選択判定が同じ艦を指すためのキー。
  public get markerKey(): string { return `${this.mapKind}-${this.id}`; }

  // 画面マーカー・一覧に出すこの艦の項目。isActive はマップ上で自艦と僚艦を塗り分ける
  // ための操作対象フラグ。
  public markerItem(viewerPos: Vec3 | null, pos: Vec3, vel: Vec3, view: ViewMode, isActive: boolean): GroupedMarkerItem {
    return modularShipMarkerItem(this, viewerPos, pos, vel, view, isActive);
  }

  // 船体 View が読むこのフレームの表示入力を返す。
  protected override renderSource(
    viewFrame: DynamicViewFrame, active: boolean,
    orbitReference: OrbitReference | null,
  ): ModularShipRenderSource {
    return modularShipRenderSource(
      this, super.renderSource(viewFrame, active, orbitReference), active,
    );
  }

  // 自身のメッシュやエフェクト等の表示資源を解放する。
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTransientCommands();
    super.dispose();
  }

  // 現在の艦状態を直列化された形へ写す。
  public override serialize(): SerializedModularShip {
    return {
      ...this.serializeEntityFields(ModularShip.kind),
      name: this.name,
      assembly: serializeShipAssembly(this.assembly),
      dockedVessels: this.connections.serializeDockedVessels(),
      collisionGrace: this.connections.serializeCollisionGrace(this.motion.state.t),
      operatingCockpitId: this.capabilities.operatingCockpitId,
      // 下位系の状態
      fire: this.fire.serialize(),
      thermal: this.motion.thermal,
      radiator: this.motion.radiator.serialize(),
      power: this.motion.power.serialize(),
      belt: this.motion.belt.serialize(),
      coolingDump: this.motion.coolingDump.serialize(),
      throttle: this.throttle.serialize(),
      altitudeAlarm: this.altitudeAlarm.serialize(),
      // 操作・表示の設定と計画
      planExecution: this.planExecution,
      autopilot: this.autopilot.serialize(),
      fineAttitude: this.fineAttitude,
      plan: this.plan.serialize(),
      carriedMaterialKg: this.motion.carriedMaterialKg,
    };
  }

  // 積載中の素材量 [kg]。
  public get carriedMaterialKg(): number { return this.motion.carriedMaterialKg; }

  // この船が基地のときの、その拠点の備蓄量 [kg]。基地でなければ 0。
  public get stockpileAmount(): number {
    return this.assembly.role === 'base' ? this.registry.stockpiles?.amountOf(this.id) ?? 0 : 0;
  }

  // 修理・建造の支払いに使える素材量 [kg]。基地ならその拠点の備蓄、そうでなければ自艦の積載。
  public get availableMaterialKg(): number {
    return this.assembly.role === 'base' ? this.stockpileAmount : this.carriedMaterialKg;
  }

  // 素材を積載し、船の質量へ加える。
  public stowMaterial(amount: number): void { this.motion.stowMaterial(amount); }

  // 修理・建造の支払いとして amount [kg] だけ素材を支払う。基地なら備蓄から、そうでなければ
  // 自艦の積載から引き、実際に支払えた量を返す。備蓄からの支払いはスロットへの書き戻しの
  // ために出来事へ記録する。
  public spendMaterial(amount: number): number {
    if (this.assembly.role === 'base') {
      const stockpiles = this.registry.stockpiles;
      if (stockpiles === undefined) return 0;
      const spent = stockpiles.withdraw(this.id, amount);
      if (spent > 0) {
        this.registry.events.record({
          kind: 'materialStockpileSpent', baseId: this.id, baseName: this.name, amount: spent,
        });
      }
      return spent;
    }
    return this.motion.spendMaterial(amount);
  }

  // 積載中の素材をすべて下ろす。
  public clearCarriedMaterial(): void { this.motion.clearCarriedMaterial(); }

  public rename(name: string): void { this.setName(name); }
}

// entity がモジュール船なら型を絞り込む。
export function isModularShip(entity: DynamicEntity): entity is ModularShip {
  return entity instanceof ModularShip;
}
