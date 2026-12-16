// 猶予による到着ノードの失効の検出と、失効時の計画の扱いの回帰テスト。
// 検出のロジック層だけを試す。出来事から告知への写しは run-events.test.ts で試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { solarSystemParts } from '../physics/test-helpers';
import { kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import { orbitalElementsOf } from '../../src/physics/elements';
import type { CelestialBody } from '../../src/physics/celestial-body';
import { v3 } from '../../src/math/vec3';
import { Plan, type NavigationCommandGoal } from '../../src/game/plan/plan';
import {
  PlanNodeRules, expiredNavigationCommandArrival,
} from '../../src/game/plan/plan-node-execution';
import type { RunEventBody, RunEventSink } from '../../src/game/run-events';
import { ModularShip } from '../../src/game/ship/modular-ship';
import type { Controllable } from '../../src/game/dynamic/entity/controllable';
import { R_EARTH } from '../../src/game/celestial/solar-system/earth-system';

const BODIES = solarSystemParts().bodies;

const SHIP_STATE = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));

// 記録した出来事を順に溜めるだけの口。
function collectingSink(collected: RunEventBody[]): RunEventSink {
  return { record: (body) => { collected.push(body); } };
}

// 計画と運動状態だけを持つ操作対象の艦の偽物。isModularShip の instanceof 判定を
// 通すため、ModularShip のプロトタイプから作る。軌道要素は実際の状態から求める。
function fakeShip(id: string, plan: Plan, state: KinematicState): Controllable {
  const ship = Object.create(ModularShip.prototype) as ModularShip;
  Object.assign(ship, {
    id,
    motion: {
      state,
      orbitalElementsAround: (center: CelestialBody, pivot: number) =>
        orbitalElementsOf(state, center, pivot),
    },
    plan,
  });
  // name は DynamicEntity のプロトタイプの getter なので、代入では置けず定義で置く。
  Object.defineProperty(ship, 'name', { value: id, configurable: true });
  return ship as unknown as Controllable;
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

export function register(): void {
  test('plan-node-rules: 猶予による消化の前後で到着が消えれば、その到着が失効したもの', () => {
    assert.equal(expiredNavigationCommandArrival(900, null), 900);
    assert.equal(expiredNavigationCommandArrival(900, 900), null);
    assert.equal(expiredNavigationCommandArrival(null, null), null);
    assert.equal(expiredNavigationCommandArrival(null, 900), null);
  });

  test('plan-node-rules: 到着ノードが 60 秒の猶予で落ちれば失効を 1 回だけ記録する', () => {
    const plan = planWithCommand('earth');
    const state = kinematicState<'eci'>(1000, SHIP_STATE.r, SHIP_STATE.v);
    const ship = fakeShip('ship-1', plan, state);
    const collected: RunEventBody[] = [];
    const rules = PlanNodeRules.create(collectingSink(collected));
    rules.update(ship, 1000, BODIES);
    assert.deepEqual(collected, [{ kind: 'navigationCommandExpired', ship: 'ship-1' }]);
    // 失効した指令は、到着の記録と目標・制約が消える。
    assert.equal(plan.nodes.length, 0);
    assert.equal(plan.navigationCommandArrival, null);
    assert.equal(plan.activeNavigationCommand, null);
    // 次のフレームでは到着の記録がもう無いので、二重に記録しない。
    rules.update(ship, 1001, BODIES);
    assert.equal(collected.length, 1);
  });

  test('plan-node-rules: 中間のノードだけが落ちても、到着が残れば失効しない', () => {
    const plan = planWithCommand('earth');
    const state = kinematicState<'eci'>(200, SHIP_STATE.r, SHIP_STATE.v);
    const ship = fakeShip('ship-1', plan, state);
    const collected: RunEventBody[] = [];
    const rules = PlanNodeRules.create(collectingSink(collected));
    rules.update(ship, 200, BODIES);
    assert.deepEqual(collected, []);
    // 出発ノードは落ち、到着ノードと指令は残る。
    assert.equal(plan.nodes.length, 1);
    assert.equal(plan.navigationCommandArrival, 900);
    assert.deepEqual(plan.activeNavigationCommand, { targetId: 'earth', maxDeltaV: null });
  });

  test('plan-node-rules: 達成による消化では失効を記録しない', () => {
    // 到着ノードだけの計画で、艦はそのノードの軌道上に居る。実行時刻ちょうどに
    // 達成判定が走り、ノードは達成として消化される。
    const anchor = kinematicState<'eci'>(0, SHIP_STATE.r, SHIP_STATE.v);
    const node = kinematicState<'eci'>(100, SHIP_STATE.r, SHIP_STATE.v);
    const goal: NavigationCommandGoal = { targetId: 'earth', maxDeltaV: null };
    const plan = Plan.create();
    plan.applyNavigationCommand(anchor, [node], goal);
    const ship = fakeShip('ship-1', plan, node);
    const collected: RunEventBody[] = [];
    const rules = PlanNodeRules.create(collectingSink(collected));
    rules.update(ship, 100, BODIES);
    assert.equal(plan.nodes.length, 0);
    assert.equal(plan.navigationCommandArrival, null);
    assert.equal(
      collected.some((body) => body.kind === 'navigationCommandExpired'),
      false,
    );
    assert.equal(
      collected.some((body) => body.kind === 'maneuverNodeAchieved'),
      true,
    );
  });

  test('plan-node-rules: 指令の無い計画では失効を記録しない', () => {
    const plan = Plan.create();
    const ship = fakeShip('ship-1', plan, SHIP_STATE);
    const collected: RunEventBody[] = [];
    const rules = PlanNodeRules.create(collectingSink(collected));
    rules.update(ship, 1000, BODIES);
    assert.deepEqual(collected, []);
  });

  test('plan-node-rules: 操作対象がいなければ何もしない', () => {
    const collected: RunEventBody[] = [];
    const rules = PlanNodeRules.create(collectingSink(collected));
    rules.update(null, 1000, BODIES);
    assert.deepEqual(collected, []);
  });
}
