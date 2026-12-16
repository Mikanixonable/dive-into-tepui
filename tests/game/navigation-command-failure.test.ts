// 進行中の航行指令の目標消滅の検出と、失敗時の計画の扱いの回帰テスト。
// 検出のロジック層だけを試す。NavigationCommand.sync() の走査・問いかけ・通知の
// 結び付きは DOM ハーネスが無く試せないため、ここでは扱わない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { solarSystemParts } from '../physics/test-helpers';
import { kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import { v3 } from '../../src/math/vec3';
import { Plan, type NavigationCommandGoal } from '../../src/game/plan/plan';
import { ModularShip } from '../../src/game/ship/modular-ship';
import { failedNavigationCommandShips } from '../../src/game/navigation/navigation-command-failure';
import { OrbitSlotRegistry } from '../../src/game/navigation/orbit-slot-registry';
import type { DynamicEntity } from '../../src/game/dynamic/entity/dynamic-entity';
import { R_EARTH } from '../../src/game/celestial/solar-system/earth-system';

const SYSTEM = solarSystemParts().system;
const EMPTY_SLOTS = OrbitSlotRegistry.create();

const LEO_ORBIT = {
  kind: 'elements' as const,
  bodyId: 'earth', epoch: 0,
  a: R_EARTH + 400e3, e: 0.001, i: 0.9, raan: 0.3, argPeriapsis: 0.7, meanAnomaly0: 1.2,
};

const SHIP_STATE = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));

// id だけを持つ生存中の戦闘対象の偽物。stateAt は与えた状態をそのまま返す。
function fakeTarget(id: string, state: KinematicState, alive = true): DynamicEntity {
  return {
    id,
    name: id,
    combatTarget: true,
    motion: { alive, state, stateAt: () => state },
  } as unknown as DynamicEntity;
}

// 計画だけを持つ船の偽物。isModularShip の instanceof 判定を通すため、
// ModularShip のプロトタイプから作る。
function fakeShip(id: string, plan: Plan, state: KinematicState = SHIP_STATE): ModularShip {
  const ship = Object.create(ModularShip.prototype) as ModularShip;
  Object.assign(ship, {
    id,
    combatTarget: true,
    motion: { alive: true, state, stateAt: () => state },
    plan,
  });
  return ship;
}

// 目標 targetId へ向かう進行中の指令を持つ計画。出発ノードと到着ノードの2件。
function planWithCommand(targetId: string, arrive = 900): Plan {
  const anchor = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
  const depart = kinematicState<'eci'>(100, anchor.r, anchor.v);
  const arriveNode = kinematicState<'eci'>(arrive, anchor.r, anchor.v);
  const goal: NavigationCommandGoal = { targetId, maxDeltaV: null };
  const plan = Plan.create();
  plan.applyNavigationCommand(anchor, [depart, arriveNode], goal);
  return plan;
}

function failedShips(
  entities: readonly DynamicEntity[], slots = EMPTY_SLOTS, simTime = 0,
): readonly ModularShip[] {
  return failedNavigationCommandShips(entities, SYSTEM, slots, null, simTime);
}

export function register(): void {
  test('navigation-command-failure: 目標が残っていれば失敗しない', () => {
    // 天体は消滅しない。
    const toEarth = fakeShip('ship-1', planWithCommand('earth'));
    assert.deepEqual(failedShips([toEarth]), []);
    // 生存中の敵も失敗しない。
    const toEnemy = fakeShip('ship-2', planWithCommand('enemy-1'));
    assert.deepEqual(failedShips([toEnemy, fakeTarget('enemy-1', SHIP_STATE)]), []);
  });

  test('navigation-command-failure: 目標の敵が名簿から消えれば失敗する', () => {
    const ship = fakeShip('ship-1', planWithCommand('enemy-1'));
    assert.deepEqual(failedShips([ship]), [ship]);
  });

  test('navigation-command-failure: 目標の敵が死ねば名簿に残っていても失敗する', () => {
    const ship = fakeShip('ship-1', planWithCommand('enemy-1'));
    const dead = fakeTarget('enemy-1', SHIP_STATE, false);
    assert.deepEqual(failedShips([ship, dead]), [ship]);
  });

  test('navigation-command-failure: 標識が削除されれば失敗する', () => {
    const slots = OrbitSlotRegistry.create();
    const slot = slots.add(LEO_ORBIT);
    const ship = fakeShip('ship-1', planWithCommand(slot.id));
    assert.deepEqual(failedShips([ship], slots), []);
    slots.remove(slot.id);
    assert.deepEqual(failedShips([ship], slots), [ship]);
  });

  test('navigation-command-failure: 味方艦の消滅も失敗する', () => {
    const base = fakeShip('base-1', Plan.create());
    const ship = fakeShip('ship-1', planWithCommand('base-1'));
    assert.deepEqual(failedShips([ship, base]), []);
    assert.deepEqual(failedShips([ship]), [ship]);
  });

  test('navigation-command-failure: 中断した指令は検出しない', () => {
    const plan = planWithCommand('enemy-1');
    plan.interruptNavigationCommand();
    const ship = fakeShip('ship-1', plan);
    assert.deepEqual(failedShips([ship]), []);
  });

  test('navigation-command-failure: 指令の無い艦は検出しない', () => {
    const ship = fakeShip('ship-1', Plan.create());
    assert.deepEqual(failedShips([ship]), []);
  });

  test('navigation-command-failure: 艦でない個体は検出しない', () => {
    // 計画を持つ偽物を名簿へ置いても、ModularShip でなければ走査の対象外。
    const notShip = fakeTarget('enemy-1', SHIP_STATE);
    Object.assign(notShip, { plan: planWithCommand('enemy-2') });
    assert.deepEqual(failedShips([notShip]), []);
  });

  test('navigation-command-failure: 操作対象でない艦も含め、名簿の全艦を検出する', () => {
    const first = fakeShip('ship-1', planWithCommand('enemy-1'));
    const second = fakeShip('ship-2', planWithCommand('enemy-2'));
    assert.deepEqual(failedShips([first, second]), [first, second]);
  });

  test('navigation-command-failure: 失敗した指令は二重に検出されない', () => {
    const plan = planWithCommand('enemy-1');
    const ship = fakeShip('ship-1', plan);
    assert.deepEqual(failedShips([ship]), [ship]);
    // 失敗の処理で記録を消すと、進行中の指令は無くなる。
    assert.deepEqual(plan.activeNavigationCommand, { targetId: 'enemy-1', maxDeltaV: null });
    plan.cancelNavigationCommand();
    assert.equal(plan.activeNavigationCommand, null);
    assert.deepEqual(failedShips([ship]), []);
  });

  test('navigation-command-failure: 失敗してもノード列は手動の計画として残る', () => {
    const plan = planWithCommand('enemy-1');
    const ship = fakeShip('ship-1', plan);
    assert.deepEqual(failedShips([ship]), [ship]);
    plan.cancelNavigationCommand();
    assert.equal(plan.nodes.length, 2);
    assert.equal(plan.navigationCommandArrival, null);
  });
}
