// [N] の自動ワープが、直近の出来事(マニューバノードか襲撃・増援の到達か航行指令の到着)
// まで進むことの回帰テスト。出来事が無ければ起こせないこと、近すぎれば理由を記録することも試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { v3 } from '../../src/math/vec3';
import { kinematicState } from '../../src/physics/kinematic-state';
import { RunEventLog } from '../../src/game/run-events';
import { SimSpeedManager } from '../../src/game/dynamic/sim-speed-manager';

// 実行時刻 t のノードの代役。
function nodeAt(t: number) {
  return kinematicState<'eci'>(t, v3(0, 0, 0), v3(0, 0, 0));
}

function setup() {
  const events = new RunEventLog();
  const manager = SimSpeedManager.create(events);
  return { events, manager };
}

export function register(): void {
  test('自動ワープ: 出来事が1件も無ければ、起こせないことを記録する', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(null, null, null, 0);
    assert.equal(manager.isAutoWarping, false);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpUnavailable', reason: 'noEvent' },
    ]);
  });

  test('自動ワープ: ノードだけあればノードまで進む', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(nodeAt(1000), null, null, 0);
    assert.equal(manager.isAutoWarping, true);
    assert.equal(manager.remainingSimulationSeconds(0), 1000);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'node' },
    ]);
  });

  test('自動ワープ: 襲撃の到達だけあれば到達時刻まで進む', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(null, 2000, null, 0);
    assert.equal(manager.isAutoWarping, true);
    assert.equal(manager.remainingSimulationSeconds(0), 2000);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'nextEvent' },
    ]);
  });

  test('自動ワープ: ノードと襲撃があれば早い方まで進む', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(nodeAt(1000), 2000, null, 0);
    assert.equal(manager.remainingSimulationSeconds(0), 1000);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'node' },
    ]);

    const later = setup();
    later.manager.toggleAutoWarpToNextEvent(nodeAt(2000), 1000, null, 0);
    assert.equal(later.manager.remainingSimulationSeconds(0), 1000);
    assert.deepEqual(later.events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'nextEvent' },
    ]);
  });

  test('自動ワープ: 航行指令の到着だけあれば到着時刻まで進む', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(null, null, 3000, 0);
    assert.equal(manager.isAutoWarping, true);
    assert.equal(manager.remainingSimulationSeconds(0), 3000);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'navigationCommand' },
    ]);
  });

  test('自動ワープ: 3つの出来事があれば最も早い航行指令の到着まで進む', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(nodeAt(2000), 1500, 1000, 0);
    assert.equal(manager.remainingSimulationSeconds(0), 1000);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'navigationCommand' },
    ]);

    const later = setup();
    later.manager.toggleAutoWarpToNextEvent(nodeAt(2000), 1000, 3000, 0);
    assert.equal(later.manager.remainingSimulationSeconds(0), 1000);
    assert.deepEqual(later.events.recent.map((event) => event.body), [
      { kind: 'autoWarpStarted', target: 'nextEvent' },
    ]);
  });

  test('自動ワープ: 出来事の時刻が近すぎれば、理由を記録する', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(nodeAt(5), null, null, 0);
    assert.equal(manager.isAutoWarping, false);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpUnavailable', reason: 'nodePassed' },
    ]);

    const later = setup();
    later.manager.toggleAutoWarpToNextEvent(null, 5, null, 0);
    assert.equal(later.manager.isAutoWarping, false);
    assert.deepEqual(later.events.recent.map((event) => event.body), [
      { kind: 'autoWarpUnavailable', reason: 'eventPassed' },
    ]);

    const command = setup();
    command.manager.toggleAutoWarpToNextEvent(null, null, 5, 0);
    assert.equal(command.manager.isAutoWarping, false);
    assert.deepEqual(command.events.recent.map((event) => event.body), [
      { kind: 'autoWarpUnavailable', reason: 'eventPassed' },
    ]);
  });

  test('自動ワープ: 進行中なら、出来事が無くても [N] で解除する', () => {
    const { events, manager } = setup();
    manager.toggleAutoWarpToNextEvent(nodeAt(1000), null, null, 0);
    assert.equal(manager.isAutoWarping, true);
    events.beginStep();
    manager.toggleAutoWarpToNextEvent(null, null, null, 0);
    assert.equal(manager.isAutoWarping, false);
    assert.deepEqual(events.recent.map((event) => event.body), [
      { kind: 'autoWarpCancelled' },
    ]);
  });

  test('自動ワープ: 目指す時刻がその指令の到着かどうかを読める', () => {
    const { manager } = setup();
    assert.equal(manager.isAutoWarpingTo(3000), false);
    manager.toggleAutoWarpToNextEvent(null, null, 3000, 0);
    assert.equal(manager.isAutoWarpingTo(3000), true);
    assert.equal(manager.isAutoWarpingTo(2000), false);
    manager.cancelAutoWarp();
    assert.equal(manager.isAutoWarpingTo(3000), false);
  });
}
