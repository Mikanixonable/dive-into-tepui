// combat-frame が標的選定と天体ラベルへ委譲することを固定する。
import * as assert from 'node:assert/strict';
import type { Input } from '../../src/input-devices/input';
import type { Controllable } from '../../src/game/dynamic/entity/controllable';
import type { ControlSelection } from '../../src/game/control-selection';
import type {
  PresentationCelestialLabels, PresentationTargetSelection,
} from '../../src/game/presentation-ports';
import type { CameraFrame } from '../../src/render/camera/camera-frame';
import { CombatFrame } from '../../src/game/view/combat-frame';
import { test } from '../harness';

// 標的選定とラベル畳み込みの呼び出しだけを記録する偽の面。
function frameWith(
  targeter: PresentationTargetSelection,
  celestialMarkers: PresentationCelestialLabels,
  controlled: Controllable | null,
): CombatFrame {
  const input = { takeClicks: () => {}, takeRightClicks: () => {} } as unknown as Input;
  const controlSelection = { current: controlled } as unknown as ControlSelection;
  return new CombatFrame(
    input,
    targeter,
    undefined as never,
    undefined as never,
    celestialMarkers,
    null,
    controlSelection,
    undefined as never,
    undefined as never,
    undefined as never,
  );
}

function fakeCamera(): CameraFrame {
  return {
    project: () => null,
    viewport: { width: 800, height: 600 },
    viewpoint: {},
  } as unknown as CameraFrame;
}

export function register(): void {
  test('combat-frame: ポインタ処理は操作中の艦を標的選定へ渡す', () => {
    const calls: unknown[][] = [];
    const targeter = {
      handleTargetSelect: (...args: unknown[]) => { calls.push(args); },
    } as unknown as PresentationTargetSelection;
    const celestialMarkers = { hideLabels: () => {} } as unknown as PresentationCelestialLabels;
    const ship = { id: 'ship-1' } as unknown as Controllable;
    const frame = frameWith(targeter, celestialMarkers, ship);
    const camera = fakeCamera();
    frame.handlePointer(camera);
    assert.equal(calls.length, 1);
    assert.strictEqual(calls[0][0], ship);
    assert.strictEqual(calls[0][1], camera.project);
    assert.strictEqual(calls[0][2], camera.viewport);
  });

  test('combat-frame: 操作対象が無ければ標的選定を呼ばない', () => {
    let called = 0;
    const targeter = {
      handleTargetSelect: () => { called += 1; },
    } as unknown as PresentationTargetSelection;
    const celestialMarkers = { hideLabels: () => {} } as unknown as PresentationCelestialLabels;
    const frame = frameWith(targeter, celestialMarkers, null);
    frame.handlePointer(fakeCamera());
    assert.equal(called, 0);
  });

  test('combat-frame: ラベル同期は天体ラベルを畳む', () => {
    const hidden: number[] = [];
    const celestialMarkers = {
      hideLabels: (nowMs: number) => { hidden.push(nowMs); },
    } as unknown as PresentationCelestialLabels;
    const targeter = { handleTargetSelect: () => {} } as unknown as PresentationTargetSelection;
    const frame = frameWith(targeter, celestialMarkers, null);
    frame.syncLabels(undefined as never, undefined as never, 1234);
    assert.deepEqual(hidden, [1234]);
  });
}
