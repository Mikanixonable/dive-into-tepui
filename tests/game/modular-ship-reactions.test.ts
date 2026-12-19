import * as assert from 'node:assert/strict';
import { Q_IDENTITY } from '../../src/math/quat';
import { v3 } from '../../src/math/vec3';
import { kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import type { Contact } from '../../src/game/dynamic/entity/contact';
import type { DynamicReactionServices } from '../../src/game/dynamic/dynamic-simulation-participant';
import type { PlayerEffects } from '../../src/game/player/player-effects';
import type { ShipAssembly } from '../../src/game/ship/ship-assembly';
import type { ShipRole } from '../../src/game/ship/ship-assembly-types';
import { ModularShipMotion } from '../../src/game/ship/modular-ship-motion';
import { ModularShipReactions } from '../../src/game/ship/modular-ship-reactions';
import {
  createBasePreset, createDefaultCombatPreset, createSalvageTenderPreset,
} from '../../src/game/ship/ship-presets';
import type { PlayerLossCause } from '../../src/game/stages/stage-outcome';
import { test } from '../harness';

// 敗北の記録だけを受ける、周回の代役。操作対象の id を与えると、その艦を操作対象として答える。
class TestStage {
  public readonly lost: { readonly reason: string; readonly cause: PlayerLossCause }[] = [];

  public constructor(private readonly controlledId: string | null) {}

  public recordPlayerLost(reason: string, cause: PlayerLossCause): void {
    this.lost.push({ reason, cause });
  }

  public isControlledShip(shipId: string): boolean {
    return shipId === this.controlledId;
  }

  public get services(): DynamicReactionServices {
    return { activeStage: this } as unknown as DynamicReactionServices;
  }
}

// 破壊演出だけを数える、演出の代役。
class TestEffects {
  public destroyed = 0;

  public destroy(): void {
    this.destroyed++;
  }

  public get effects(): PlayerEffects {
    return this as unknown as PlayerEffects;
  }
}

function state(): KinematicState<'eci'> {
  return kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
}

function surfaceContact(): Contact {
  const selfState = state();
  return { t: 0, point: v3(), normal: v3(0, 0, 1), selfState, otherState: selfState };
}

function reactionsFor(assembly: ShipAssembly, expectedRole: ShipRole, controlledId: string | null): {
  readonly reactions: ModularShipReactions;
  readonly motion: ModularShipMotion;
  readonly stage: TestStage;
  readonly effects: TestEffects;
} {
  assert.equal(assembly.role, expectedRole);
  const motion = new ModularShipMotion(
    assembly, state(), { q: Q_IDENTITY, w: v3(), inertia: v3(1, 1, 1) },
  );
  const stage = new TestStage(controlledId);
  const effects = new TestEffects();
  const reactions = new ModularShipReactions({
    motion,
    assembly,
    effects: effects.effects,
    shipId: 'test-ship',
    syncAfterDamage: () => {},
  });
  return { reactions, motion, stage, effects };
}

export function register(): void {
  test('modular ship reactions: 自艦の地表接触は破壊し、敗北を記録する', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createDefaultCombatPreset(), 'ship', null);
    reactions.receiveSurfaceContact(null, surfaceContact(), stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 1);
    assert.equal(stage.lost[0]?.reason, '天体の地表へ到達し機体は失われた');
    assert.equal(stage.lost[0]?.cause, 'surface');
  });

  test('modular ship reactions: 基地の地表接触は破壊するが、敗北を記録しない', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createBasePreset(), 'base', null);
    reactions.receiveSurfaceContact(null, surfaceContact(), stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 0);
  });

  test('modular ship reactions: 補給艇の地表接触は破壊するが、敗北を記録しない', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createSalvageTenderPreset([]), 'material', null);
    reactions.receiveSurfaceContact(null, surfaceContact(), stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 0);
  });

  test('modular ship reactions: 操作対象の基地の地表接触は敗北を記録する', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createBasePreset(), 'base', 'test-ship');
    reactions.receiveSurfaceContact(null, surfaceContact(), stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 1);
    assert.equal(stage.lost[0]?.cause, 'surface');
  });

  test('modular ship reactions: 自艦の構造喪失は敗北を記録する', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createDefaultCombatPreset(), 'ship', null);
    reactions.receiveStructuralLoss(stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 1);
    assert.equal(stage.lost[0]?.cause, 'structural');
  });

  test('modular ship reactions: 基地の構造喪失は敗北を記録しない', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createBasePreset(), 'base', null);
    reactions.receiveStructuralLoss(stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 0);
  });

  test('modular ship reactions: 自艦の焼失は敗北を記録する', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createDefaultCombatPreset(), 'ship', null);
    reactions.receiveBurnUp(stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 1);
    assert.equal(stage.lost[0]?.cause, 'heatOverload');
  });

  test('modular ship reactions: 基地の焼失は敗北を記録しない', () => {
    const { reactions, motion, stage, effects } = reactionsFor(createBasePreset(), 'base', null);
    reactions.receiveBurnUp(stage.services);
    assert.equal(motion.alive, false);
    assert.equal(effects.destroyed, 1);
    assert.equal(stage.lost.length, 0);
  });
}
