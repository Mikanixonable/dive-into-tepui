// 航行指令を持つ艦の計画の列から、最も早い到着予定時刻を読むことの回帰テスト。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { kinematicState } from '../../src/physics/kinematic-state';
import { v3 } from '../../src/math/vec3';
import { Plan, type NavigationCommandGoal } from '../../src/game/plan/plan';
import { nextNavigationCommandArrival } from '../../src/game/navigation/navigation-command-arrival';

// 時刻 t のノードを1つ持つ、到着予定時刻が arrive の計画。
function planWithArrival(anchorT: number, arrive: number): Plan {
  const anchor = kinematicState<'eci'>(anchorT, v3(7e6, 0, 0), v3(0, 7.5e3, 0));
  const arriveNode = kinematicState<'eci'>(arrive, v3(7e6, 0, 0), v3(0, 7.5e3, 0));
  const plan = Plan.create();
  plan.applyNavigationCommand(anchor, [arriveNode], COMMAND_GOAL);
  return plan;
}

const COMMAND_GOAL: NavigationCommandGoal = { targetId: 'earth', maxDeltaV: null };

export function register(): void {
  test('navigation-command-arrival: 指令が無ければ null', () => {
    assert.equal(nextNavigationCommandArrival([]), null);
    assert.equal(nextNavigationCommandArrival([Plan.create()]), null);
  });

  test('navigation-command-arrival: 複数の計画のうち最も早い到着を読む', () => {
    const plans = [planWithArrival(0, 3000), planWithArrival(0, 1000), planWithArrival(0, 2000)];
    assert.equal(nextNavigationCommandArrival(plans), 1000);
  });

  test('navigation-command-arrival: 指令の無い計画は無視する', () => {
    const plans = [Plan.create(), planWithArrival(0, 1500)];
    assert.equal(nextNavigationCommandArrival(plans), 1500);
  });
}
