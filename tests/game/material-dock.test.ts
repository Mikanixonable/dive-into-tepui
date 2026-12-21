// 基地へのドッキングで積載中の素材が備蓄へ移ることと、基地でない合体では積載が残ることの回帰テスト。
// ModularShip の実体は描画で document を要するため、運動・組立・能力は実物で、
// 船体としての顔だけを代役で組み、接続操作そのものを試す。
import * as assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { test } from '../harness';
import { Q_IDENTITY, qFromAxisAngle, qInvert, qMul, qRotate, LOCAL_FORWARD, type Quat } from '../../src/math/quat';
import { add, cross, len, norm, scale, sub, v3, type Vec3 } from '../../src/math/vec3';
import { kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import type { Attitude } from '../../src/physics/attitude';
import type { ModularShip, ModularShipInit } from '../../src/game/ship/modular-ship';
import { ModularShipMotion } from '../../src/game/ship/modular-ship-motion';
import { ShipCapabilities } from '../../src/game/ship/ship-capabilities';
import {
  ModularShipConnectionOperations, type DockedVesselRecord,
} from '../../src/game/ship/modular-ship-connection-operations';
import { deserializeDockedVessels } from '../../src/game/ship/ship-assembly-serialization';
import type { ShipAssembly } from '../../src/game/ship/ship-assembly';
import { createBasePreset, createDefaultCombatPreset } from '../../src/game/ship/ship-presets';
import { dockingEligibility } from '../../src/game/ship/ship-connection-rules';
import { shipPhysicsShape } from '../../src/game/ship/ship-physics-shape';
import { RunMaterialStockpiles, type MaterialStockpiles } from '../../src/game/material-stockpile';
import { MOON_DEPOT_BASE_ID } from '../../src/game/lunar-mining';
import { repairMaterialCostPerHp } from '../../src/game/ship/ship-material-pricing';
import { EntityIdAllocators } from '../../src/game/dynamic/entity/entity-id';
import type { DynamicEntity } from '../../src/game/dynamic/entity/dynamic-entity';
import type { EntityRegistry, SpawnRecord } from '../../src/game/dynamic/entity-registry';
import type { ControlSelection } from '../../src/game/control-selection';
import type { RunEventBody } from '../../src/game/run-events';

// 備蓄の作業写しと出来事の記録を持つ、ドッキングが読む台帳の最小の代役。
class TestRegistry implements EntityRegistry {
  public readonly idAllocators = new EntityIdAllocators();
  public readonly events = {
    record: (body: RunEventBody): void => { this.recorded.push(body); },
  };
  public readonly recorded: RunEventBody[] = [];
  public readonly pendingEnemyCount = 0;

  public constructor(public readonly stockpiles?: MaterialStockpiles) {}

  public add(_entity: DynamicEntity): void {}

  public spawnWhenReady(_record: SpawnRecord): void {}
}

// 運動・組立・能力は実物で、船体としての顔だけを代役で組んだ船。接続操作の持ち主として渡す。
function makeShip(
  init: ModularShipInit, registry: EntityRegistry, scene: THREE.Scene,
  dockedVessels: readonly (readonly [string, DockedVesselRecord])[] = [],
): ModularShip {
  const assembly = init.assembly ?? createDefaultCombatPreset();
  const state = init.state ?? kinematicState<'eci'>(0, v3(1, 0, 0), v3(0, 1, 0));
  const att = init.att ?? { q: Q_IDENTITY, w: v3(), inertia: v3(1, 1, 1) };
  const name = init.name ?? '船';
  const motion = new ModularShipMotion(assembly, state, att);
  const capabilities = new ShipCapabilities(assembly, init.operatingCockpitId ?? null);
  const id = registry.idAllocators.entity.next(init.id ?? name);
  // host を先に組み、船を後から差し込む。接続操作が host.ship として船自身を指す。
  const host = {
    ship: null as unknown as ModularShip,
    id,
    name,
    scene,
    assembly,
    capabilities,
    motion,
    registry,
    createShip: (next: ModularShipInit, nextRegistry: EntityRegistry): ModularShip => (
      makeShip(next, nextRegistry, scene)
    ),
    clearTransientCommands: (): void => {},
    syncAssemblyDerivedState: (): void => {},
  };
  const connections = new ModularShipConnectionOperations(host, dockedVessels);
  const ship = {
    id,
    name,
    assembly,
    motion,
    capabilities,
    connections,
    get carriedMaterialKg(): number { return motion.carriedMaterialKg; },
    stowMaterial(amount: number): void { motion.stowMaterial(amount); },
    clearCarriedMaterial(): void { motion.clearCarriedMaterial(); },
    // 修理・建造の支払いに使える素材量。基地なら備蓄、そうでなければ自艦の積載。
    get availableMaterialKg(): number {
      return assembly.role === 'base' ? registry.stockpiles?.amountOf(id) ?? 0 : motion.carriedMaterialKg;
    },
    // 修理・建造の支払い。基地なら備蓄から引き、出来事へ記録する。実物の ModularShip と同じ顔。
    spendMaterial(amount: number): number {
      if (assembly.role === 'base') {
        const stockpiles = registry.stockpiles;
        if (stockpiles === undefined) return 0;
        const spent = stockpiles.withdraw(id, amount);
        if (spent > 0) {
          registry.events.record({ kind: 'materialStockpileSpent', baseId: id, baseName: name, amount: spent });
        }
        return spent;
      }
      return motion.spendMaterial(amount);
    },
    clearTransientCommands(): void {},
    dock(other: ModularShip, localPortId: string, otherPortId: string, selection: ControlSelection): ModularShip {
      return connections.dock(other, localPortId, otherPortId, selection);
    },
    undock(portId: string, nextRegistry: EntityRegistry): ModularShip {
      return connections.undock(portId, nextRegistry);
    },
  } as unknown as ModularShip;
  host.ship = ship;
  return ship;
}

// 接舷部の world pose。dockingEligibility が読む点・軸・回転を、同じ式で求める。
function portPose(ship: ModularShip, moduleId: string): { point: Vec3; axis: Vec3; rotation: Quat } {
  const definition = ship.assembly.definition(moduleId);
  const transform = ship.assembly.worldTransformOf(moduleId);
  assert.ok(definition !== null && transform !== null);
  const rotation = qMul(ship.motion.att.q, transform.rotation);
  const axis = norm(qRotate(rotation, LOCAL_FORWARD));
  const center = ship.motion.assemblyToEci(transform.position);
  return { point: add(center, scale(axis, definition.length / 2)), axis, rotation };
}

// first の接舷部へ、secondAssembly の接舷部が正対する姿勢と位置を求める。速度と角速度は 0。
function facingState(
  first: ModularShip, firstPortId: string, secondAssembly: ShipAssembly,
): { state: KinematicState; att: Attitude } {
  const portId = secondAssembly.module('dock-left') !== null ? 'dock-left' : 'docking-port';
  const { point, axis, rotation } = portPose(first, firstPortId);
  const transform = secondAssembly.worldTransformOf(portId);
  const definition = secondAssembly.definition(portId);
  const shape = shipPhysicsShape(secondAssembly);
  assert.ok(transform !== null && definition !== null && shape !== null);
  // axis に直交する軸まわりの 180° 回転で、接舷部の軸を反対向きにする。
  const perp = Math.abs(axis.y) < 0.9 ? cross(axis, v3(0, 1, 0)) : cross(axis, v3(1, 0, 0));
  const flipped = qMul(qFromAxisAngle(norm(perp), Math.PI), rotation);
  const q = qMul(flipped, qInvert(transform.rotation));
  const att: Attitude = { q, w: v3(), inertia: v3(1, 1, 1) };
  const axisSecond = norm(qRotate(flipped, LOCAL_FORWARD));
  // second の重心位置を、接舷点が first の接舷点に重なるよう決める。
  const r = add(
    add(sub(point, scale(axisSecond, definition.length / 2)), qRotate(q, shape.centerOffset)),
    scale(qRotate(q, transform.position), -1),
  );
  return { state: kinematicState<'eci'>(0, r, v3()), att };
}

function attitude(): Attitude {
  return { q: Q_IDENTITY, w: v3(), inertia: v3(1, 1, 1) };
}

// 選択の代役。接舷では選ばれていない船同士として扱う。
function fakeSelection(): ControlSelection {
  return { current: null, remove: () => {}, select: () => {} } as unknown as ControlSelection;
}

// 接舷できる配置であることを確かめてから、接舷する。
function dockChecked(
  first: ModularShip, firstPortId: string, second: ModularShip, secondPortId: string,
): ModularShip {
  const eligibility = dockingEligibility(first, firstPortId, second, secondPortId);
  assert.equal(eligibility.eligible, true, eligibility.reasons.join(', '));
  return first.dock(second, firstPortId, secondPortId, fakeSelection());
}

// 基地を起点に戦闘船とドッキングする。質量が同じため起点の基地が生き残る船になる。
function dockedBaseWithCombat(): {
  merged: ModularShip; base: ModularShip; stockpiles: RunMaterialStockpiles; registry: TestRegistry;
} {
  const scene = new THREE.Scene();
  const stockpiles = new RunMaterialStockpiles();
  const registry = new TestRegistry(stockpiles);
  const baseState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
  const base = makeShip(
    { name: '基地', state: baseState, att: attitude(), assembly: createBasePreset() },
    registry, scene,
  );
  const shipAssembly = createDefaultCombatPreset();
  const { state, att } = facingState(base, 'dock-left', shipAssembly);
  const ship = makeShip({ name: '戦闘船', state, att, assembly: shipAssembly }, registry, scene);
  const merged = dockChecked(base, 'dock-left', ship, 'docking-port');
  return { merged, base, stockpiles, registry };
}

// 合体船の最初のタンクを missing だけ損傷させ、その定義と HP 1 あたりの修理費を返す。
function damageTank(merged: ModularShip, missing: number): {
  id: string; maxHp: number; perHp: number;
} {
  const tank = merged.assembly.modules.find(module => module.kind === 'tank');
  assert.ok(tank !== undefined);
  const definition = merged.assembly.definition(tank.id);
  assert.ok(definition !== null);
  merged.assembly.setHp(tank.id, definition.maxHp - missing);
  return { id: tank.id, maxHp: definition.maxHp, perHp: repairMaterialCostPerHp(definition) };
}

export function register(): void {
  test('素材の移送: 基地へのドッキングで両船の積載が基地の備蓄へ移る', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip({ name: '基地', state, att, assembly: baseAssembly }, registry, scene);
    ship.stowMaterial(12);
    base.stowMaterial(5);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');

    // 基地が消える側でも、備蓄は生き残る合体船の拠点へ寄る。
    assert.equal(stockpiles.amountOf(merged.id), 17);
    assert.equal(stockpiles.amountOf(base.id), 0);
    assert.equal(merged.carriedMaterialKg, 0);
    assert.ok(Math.abs(merged.motion.mass - merged.assembly.totalMass) < 1e-9);
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpiled'),
      [{ kind: 'materialStockpiled', baseId: merged.id, baseName: '戦闘船', amount: 17 }],
    );
  });

  test('素材の移送: 基地が消える側でも既存の備蓄は生き残る船へ寄る', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip({ name: '基地', state, att, assembly: baseAssembly }, registry, scene);
    stockpiles.deposit(base.id, 100);
    ship.stowMaterial(12);
    base.stowMaterial(5);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');

    assert.equal(merged.id, ship.id);
    assert.equal(stockpiles.amountOf(merged.id), 117);
    assert.equal(stockpiles.amountOf(base.id), 0);
    assert.equal(merged.availableMaterialKg, 117);
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpileSpent'),
      [{ kind: 'materialStockpileSpent', baseId: base.id, baseName: '基地', amount: 100 }],
    );
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpiled'),
      [
        { kind: 'materialStockpiled', baseId: merged.id, baseName: '戦闘船', amount: 100 },
        { kind: 'materialStockpiled', baseId: merged.id, baseName: '戦闘船', amount: 17 },
      ],
    );
  });

  test('素材の移送: 分離で寄せた備蓄は基地の id へ戻る', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip(
      { name: '基地', id: MOON_DEPOT_BASE_ID, state, att, assembly: baseAssembly },
      registry, scene,
    );
    stockpiles.deposit(base.id, 100);
    ship.stowMaterial(12);
    base.stowMaterial(5);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');
    assert.equal(stockpiles.amountOf(merged.id), 117);
    assert.equal(stockpiles.amountOf(base.id), 0);

    const detached = merged.undock('docking-port', registry);

    // 分離した基地が元の id を取り戻し、寄せた備蓄もその id へ戻る。
    assert.equal(detached.id, base.id);
    assert.equal(stockpiles.amountOf(base.id), 117);
    assert.equal(stockpiles.amountOf(merged.id), 0);
    assert.equal(detached.availableMaterialKg, 117);
    assert.equal(merged.availableMaterialKg, 0);
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpileSpent'),
      [
        { kind: 'materialStockpileSpent', baseId: base.id, baseName: '基地', amount: 100 },
        { kind: 'materialStockpileSpent', baseId: merged.id, baseName: '戦闘船', amount: 117 },
      ],
    );
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpiled'),
      [
        { kind: 'materialStockpiled', baseId: merged.id, baseName: '戦闘船', amount: 100 },
        { kind: 'materialStockpiled', baseId: merged.id, baseName: '戦闘船', amount: 17 },
        { kind: 'materialStockpiled', baseId: base.id, baseName: '基地', amount: 117 },
      ],
    );
  });

  test('素材の移送: 基地が生き残る側の分離では備蓄は基地の id に残る', () => {
    const { merged, base, stockpiles, registry } = dockedBaseWithCombat();
    assert.equal(merged.id, base.id);
    stockpiles.deposit(merged.id, 50);
    const before = registry.recorded.length;

    const detached = merged.undock('docking-port', registry);

    assert.notEqual(detached.id, base.id);
    assert.equal(stockpiles.amountOf(base.id), 50);
    assert.equal(stockpiles.amountOf(detached.id), 0);
    assert.equal(registry.recorded.length, before);
  });

  test('素材の移送: コックピットを失った基地の分離でも備蓄は基地の id へ戻る', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip(
      { name: '基地', id: MOON_DEPOT_BASE_ID, state, att, assembly: baseAssembly },
      registry, scene,
    );
    stockpiles.deposit(base.id, 100);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');
    assert.equal(stockpiles.amountOf(merged.id), 100);
    // 基地側のコックピットを壊す。合体では移動側の id に基地の id が名前空間として付く。
    // 分離した基地は物資の役割になるが、接舷記録が備蓄の持ち主を指すため備蓄は戻る。
    merged.assembly.setHp(`${MOON_DEPOT_BASE_ID}:cockpit`, 0);
    assert.equal(merged.assembly.role, 'base');

    const detached = merged.undock('docking-port', registry);

    assert.equal(detached.id, base.id);
    assert.equal(detached.assembly.role, 'material');
    assert.equal(stockpiles.amountOf(base.id), 100);
    assert.equal(stockpiles.amountOf(merged.id), 0);
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpileSpent'),
      [
        { kind: 'materialStockpileSpent', baseId: base.id, baseName: '基地', amount: 100 },
        { kind: 'materialStockpileSpent', baseId: merged.id, baseName: '戦闘船', amount: 100 },
      ],
    );
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpiled'),
      [
        { kind: 'materialStockpiled', baseId: merged.id, baseName: '戦闘船', amount: 100 },
        { kind: 'materialStockpiled', baseId: base.id, baseName: '基地', amount: 100 },
      ],
    );
  });

  test('素材の移送: コックピットを失った基地へ再び接舷すると備蓄は合体船へ寄り修理に使える', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip(
      { name: '基地', id: MOON_DEPOT_BASE_ID, state, att, assembly: baseAssembly },
      registry, scene,
    );
    stockpiles.deposit(base.id, 100);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');
    merged.assembly.setHp(`${MOON_DEPOT_BASE_ID}:cockpit`, 0);
    const detached = merged.undock('docking-port', registry);
    assert.equal(detached.assembly.role, 'material');
    assert.equal(stockpiles.amountOf(base.id), 100);

    // 分離直後はまだ接舷部が向き合っている。分離の反発で付いた相対速度を消してから再び接舷する。
    detached.motion.reset(kinematicState<'eci'>(0, detached.motion.state.r, merged.motion.state.v));
    const rejoined = dockChecked(merged, 'docking-port', detached, 'dock-left');

    assert.equal(rejoined.id, merged.id);
    assert.equal(stockpiles.amountOf(merged.id), 100);
    assert.equal(stockpiles.amountOf(base.id), 0);
    assert.equal(rejoined.availableMaterialKg, 100);
    assert.deepEqual(rejoined.connections.parkedStockpileOwnerIds(), [base.id]);
  });

  test('接舷記録: 寄せた備蓄の持ち主は直列化され復元される', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip(
      { name: '基地', id: MOON_DEPOT_BASE_ID, state, att, assembly: baseAssembly },
      registry, scene,
    );
    stockpiles.deposit(base.id, 100);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');

    const serialized = merged.connections.serializeDockedVessels();
    assert.equal(serialized.length, 1);
    assert.equal(serialized[0]?.stockpileOwnerId, base.id);
    const restored = makeShip(
      { name: '復元船', state: shipState, att: attitude(), assembly: merged.assembly },
      registry, scene,
      deserializeDockedVessels(serialized, merged.assembly).map(record => [
        record.connectionId,
        {
          id: record.id, name: record.name,
          ...(record.stockpileOwnerId === undefined
            ? {} : { stockpileOwnerId: record.stockpileOwnerId }),
        },
      ] as const),
    );
    assert.deepEqual(restored.connections.parkedStockpileOwnerIds(), [base.id]);
  });

  test('素材の移送: 基地でない船同士のドッキングでは積載が合体船に残る', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const first = makeShip(
      { name: '戦闘船1', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const secondAssembly = createDefaultCombatPreset();
    const { state, att } = facingState(first, 'docking-port', secondAssembly);
    const second = makeShip({ name: '戦闘船2', state, att, assembly: secondAssembly }, registry, scene);
    first.stowMaterial(12);
    second.stowMaterial(8);

    const merged = dockChecked(first, 'docking-port', second, 'docking-port');

    assert.equal(merged.carriedMaterialKg, 20);
    assert.ok(Math.abs(merged.motion.mass - (merged.assembly.totalMass + 20)) < 1e-9);
    assert.equal(registry.recorded.filter(body => body.kind === 'materialStockpiled').length, 0);
    assert.equal(stockpiles.amountOf(first.id), 0);
    assert.equal(stockpiles.amountOf(second.id), 0);
  });

  test('素材の移送: 備蓄の作業写しが無くても、基地へのドッキングで素材は失われない', () => {
    const scene = new THREE.Scene();
    const registry = new TestRegistry(undefined);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip({ name: '基地', state, att, assembly: baseAssembly }, registry, scene);
    ship.stowMaterial(12);
    base.stowMaterial(5);

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');

    assert.equal(merged.carriedMaterialKg, 17);
    assert.equal(registry.recorded.filter(body => body.kind === 'materialStockpiled').length, 0);
  });

  test('素材の移送: 分離では積載は残る側の船に残り、分離した船は 0 から始める', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const first = makeShip(
      { name: '戦闘船1', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const secondAssembly = createDefaultCombatPreset();
    const { state, att } = facingState(first, 'docking-port', secondAssembly);
    const second = makeShip({ name: '戦闘船2', state, att, assembly: secondAssembly }, registry, scene);
    first.stowMaterial(12);
    second.stowMaterial(8);
    const merged = dockChecked(first, 'docking-port', second, 'docking-port');
    assert.equal(merged.carriedMaterialKg, 20);

    const detached = merged.undock('docking-port', registry);

    assert.notEqual(detached.id, merged.id);
    assert.equal(merged.carriedMaterialKg, 20);
    assert.equal(detached.carriedMaterialKg, 0);
    assert.ok(len(sub(merged.motion.state.r, detached.motion.state.r)) > 0);
  });

  test('接舷記録: 基地が消える側のドッキングで合体船が基地を抱える', () => {
    const scene = new THREE.Scene();
    const stockpiles = new RunMaterialStockpiles();
    const registry = new TestRegistry(stockpiles);
    const shipState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3());
    const ship = makeShip(
      { name: '戦闘船', state: shipState, att: attitude(), assembly: createDefaultCombatPreset() },
      registry, scene,
    );
    const baseAssembly = createBasePreset();
    const { state, att } = facingState(ship, 'docking-port', baseAssembly);
    const base = makeShip(
      { name: '基地', id: MOON_DEPOT_BASE_ID, state, att, assembly: baseAssembly },
      registry, scene,
    );

    const merged = dockChecked(ship, 'docking-port', base, 'dock-left');

    // 質量が同じため起点の戦闘船が生き残り、基地は接舷記録に残る。
    assert.equal(merged.id, ship.id);
    assert.equal(merged.connections.hasDockedVessel(base.id), true);
    assert.equal(merged.connections.hasDockedVessel(ship.id), false);

    const detached = merged.undock('docking-port', registry);
    assert.equal(detached.id, base.id);
    assert.equal(merged.connections.hasDockedVessel(base.id), false);
  });

  test('ドック修理: 接続していないドックでは修理は始まらない', () => {
    const { merged } = dockedBaseWithCombat();
    assert.throws(() => merged.connections.repairAtDock('dock-right'), /not connected/);
  });

  test('ドック修理: 10 HP/秒で進み、進んだぶんだけ備蓄から支払う', () => {
    const { merged, base, stockpiles, registry } = dockedBaseWithCombat();
    assert.equal(merged.id, base.id);
    stockpiles.deposit(merged.id, 1000);
    const { id, maxHp, perHp } = damageTank(merged, 50);

    merged.connections.repairAtDock('dock-left');
    merged.connections.advanceRepair(1, false);

    const tank = merged.assembly.module(id);
    assert.ok(tank !== null);
    assert.equal(tank.hp, maxHp - 40);
    assert.equal(stockpiles.amountOf(merged.id), 1000 - 10 * perHp);
    assert.deepEqual(
      registry.recorded.filter(body => body.kind === 'materialStockpileSpent'),
      [{ kind: 'materialStockpileSpent', baseId: merged.id, baseName: '基地', amount: 10 * perHp }],
    );
  });

  test('ドック修理: 素材が足りなくなればそこで止まる', () => {
    const { merged, stockpiles } = dockedBaseWithCombat();
    const { id, maxHp, perHp } = damageTank(merged, 50);
    stockpiles.deposit(merged.id, 5 * perHp);

    merged.connections.repairAtDock('dock-left');
    merged.connections.advanceRepair(10, false);

    const tank = merged.assembly.module(id);
    assert.ok(tank !== null);
    assert.equal(tank.hp, maxHp - 45);
    assert.equal(stockpiles.amountOf(merged.id), 0);
    merged.connections.advanceRepair(10, false);
    assert.equal(merged.assembly.module(id)?.hp, maxHp - 45);
    assert.equal(stockpiles.amountOf(merged.id), 0);
  });

  test('ドック修理: 直し切ればジョブは終わり、余分な支払いは無い', () => {
    const { merged, stockpiles } = dockedBaseWithCombat();
    const { id, maxHp, perHp } = damageTank(merged, 5);
    stockpiles.deposit(merged.id, 1000);

    merged.connections.repairAtDock('dock-left');
    merged.connections.advanceRepair(1, false);
    assert.equal(merged.assembly.module(id)?.hp, maxHp);
    assert.equal(stockpiles.amountOf(merged.id), 1000 - 5 * perHp);
    merged.connections.advanceRepair(1, false);
    assert.equal(merged.assembly.module(id)?.hp, maxHp);
    assert.equal(stockpiles.amountOf(merged.id), 1000 - 5 * perHp);
  });

  test('ドック修理: 無料なら即時全回復し、備蓄は減らない', () => {
    const { merged, stockpiles } = dockedBaseWithCombat();
    const { id, maxHp } = damageTank(merged, 50);
    stockpiles.deposit(merged.id, 1000);

    merged.connections.repairAtDock('dock-left');
    merged.connections.advanceRepair(1, true);

    assert.equal(merged.assembly.module(id)?.hp, maxHp);
    assert.equal(stockpiles.amountOf(merged.id), 1000);
  });

  test('ドック修理: ドックが壊れれば修理は止まる', () => {
    const { merged, stockpiles } = dockedBaseWithCombat();
    const { id, maxHp, perHp } = damageTank(merged, 50);
    stockpiles.deposit(merged.id, 1000);

    merged.connections.repairAtDock('dock-left');
    merged.connections.advanceRepair(1, false);
    assert.equal(merged.assembly.module(id)?.hp, maxHp - 40);
    merged.assembly.setHp('dock-left', 0);
    merged.connections.advanceRepair(10, false);
    assert.equal(merged.assembly.module(id)?.hp, maxHp - 40);
    assert.equal(stockpiles.amountOf(merged.id), 1000 - 10 * perHp);
  });
}
