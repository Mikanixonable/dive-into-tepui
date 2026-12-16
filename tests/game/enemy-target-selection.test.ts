// 敵が狙う自艦の選択の回帰テスト。追跡艦が交戦圏内にいればそれを、遠ければ交戦圏内で
// 最も近い自艦(拠点を含む)を狙うこと(SPEC GAME.md 2.9)を試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { v3 } from '../../src/math/vec3';
import { kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import { targetShipFor } from '../../src/game/dynamic/dynamic-system';
import { ENGAGEMENT_RANGE } from '../../src/game/dynamic/engagement-zone';
import type { Enemy } from '../../src/game/dynamic/entity/enemy';
import type { ModularShip } from '../../src/game/ship/modular-ship';

// 位置だけを持つ自艦の代役。x は原点からの距離 [m]。
function shipAt(x: number, alive = true): ModularShip {
  const state = kinematicState<'eci'>(0, v3(x, 0, 0), v3(0, 0, 0));
  return { motion: { state, alive } } as unknown as ModularShip;
}

// 位置だけを持つ敵機の代役。
function enemyAt(x: number): Enemy {
  const state: KinematicState = kinematicState<'eci'>(0, v3(x, 0, 0), v3(0, 0, 0));
  return { motion: { state, alive: true } } as unknown as Enemy;
}

export function register(): void {
  test('敵の標的選択: 追跡艦が交戦圏内にいれば、他の艦が近くても追跡艦を狙う', () => {
    const enemy = enemyAt(0);
    const tracked = shipAt(10e3);
    const base = shipAt(5e3);
    assert.equal(targetShipFor(enemy, tracked, [tracked, base]), tracked);
  });

  test('敵の標的選択: 追跡艦が交戦圏の外なら、交戦圏内の拠点を狙う', () => {
    const enemy = enemyAt(0);
    const tracked = shipAt(100e3);
    const base = shipAt(20e3);
    assert.equal(targetShipFor(enemy, tracked, [tracked, base]), base);
  });

  test('敵の標的選択: 交戦圏内に自艦が複数あれば、最も近いものを狙う', () => {
    const enemy = enemyAt(0);
    const tracked = shipAt(100e3);
    const base = shipAt(20e3);
    const tender = shipAt(10e3);
    assert.equal(targetShipFor(enemy, tracked, [tracked, base, tender]), tender);
  });

  test('敵の標的選択: 交戦圏内に自艦が無ければ追跡艦を渡す', () => {
    const enemy = enemyAt(0);
    const tracked = shipAt(100e3);
    const base = shipAt(40e3);
    assert.equal(targetShipFor(enemy, tracked, [tracked, base]), tracked);
  });

  test('敵の標的選択: 死んだ自艦は狙わない', () => {
    const enemy = enemyAt(0);
    const tracked = shipAt(100e3);
    const deadBase = shipAt(10e3, false);
    const tender = shipAt(20e3);
    assert.equal(targetShipFor(enemy, tracked, [tracked, deadBase, tender]), tender);
  });

  test('敵の標的選択: 追跡艦がちょうど交戦圏の境界なら、交戦圏内とはみなさない', () => {
    const enemy = enemyAt(0);
    const tracked = shipAt(ENGAGEMENT_RANGE);
    const base = shipAt(20e3);
    assert.equal(targetShipFor(enemy, tracked, [tracked, base]), base);
  });
}
