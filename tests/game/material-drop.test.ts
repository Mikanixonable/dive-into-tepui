// 撃破で敵機の位置へ落ちる素材ピックアップ(撃破ドロップ)と、その回収・遠方消滅・直列化の回帰テスト。
import * as assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { test } from '../harness';
import { len, scale, sub, v3 } from '../../src/math/vec3';
import { kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import { Stage } from '../../src/game/stages/stage';
import type { GamePhase } from '../../src/game/stages/stage-types';
import { ScoreCounter } from '../../src/game/stages/stage-utils/score-counter';
import { dropMaterialOf, Logistics } from '../../src/game/stages/stage-utils/logistics';
import { EntityIdAllocators } from '../../src/game/dynamic/entity/entity-id';
import { BODY_REVEAL_BASE } from '../../src/game/stages/body-reveal';
import {
  isAmmoPickup, isMaterialPickup, MaterialPickup, type SerializedMaterialPickup,
} from '../../src/game/dynamic/entity/pickup';
import type { DynamicEntity } from '../../src/game/dynamic/entity/dynamic-entity';
import type { EntityRegistry, SpawnRecord } from '../../src/game/dynamic/entity-registry';
import type { EntityRoster } from '../../src/game/dynamic/entity-registry';
import type { Enemy } from '../../src/game/dynamic/entity/enemy';
import type { FormationRole } from '../../src/game/dynamic/entity/entity-kind';
import type { ModularShip } from '../../src/game/ship/modular-ship';
import type { SimSpeedManager } from '../../src/game/dynamic/sim-speed-manager';
import type { RunEventBody } from '../../src/game/run-events';
import type { ShipBlueprintShelf } from '../../src/game/ship/ship-blueprint';

// エンティティを配列へ積むだけの、補給と撃破記録が受け取る台帳の最小の代役。記録した出来事も残す。
class TestDynamicSystem implements EntityRegistry, EntityRoster {
  public readonly idAllocators = new EntityIdAllocators();
  public readonly events = {
    record: (body: RunEventBody): void => { this.recorded.push(body); },
  };
  public readonly recorded: RunEventBody[] = [];
  public readonly pendingEnemyCount = 0;
  public readonly collectionRevision = 0;
  public readonly simTime = 0;
  private readonly entities: DynamicEntity[] = [];

  public add(entity: DynamicEntity): void {
    this.entities.push(entity);
  }

  public spawnWhenReady(_record: SpawnRecord): void {}

  public all(): readonly DynamicEntity[] {
    return this.entities;
  }
}

// Stage はコンストラクタで DOM を要する状況パネルを組むので、node では撃破記録が読む欄だけを
// 差し込んだ骨組みを作り、死因による分岐を試す。
interface BareStageFields {
  scoreCounter: ScoreCounter;
  logistics: Logistics;
  _phase: GamePhase;
  _dynamicSystem: EntityRegistry & EntityRoster;
  blueprintShelf: ShipBlueprintShelf;
  grantedSalvageNames: Set<string>;
  _revealedBodies: readonly string[];
}

// playerState が null なら自機が居ない。居るときは、撃破記録が読む自機の運動状態だけを持つ面を差し込む。
function bareStage(
  system: TestDynamicSystem, playerState: KinematicState | null = null,
): { stage: Stage; logistics: Logistics } {
  const stage = Object.create(Stage.prototype) as Stage;
  const logistics = new Logistics(new THREE.Scene(), system, false);
  const fields = stage as unknown as BareStageFields;
  fields.scoreCounter = new ScoreCounter();
  fields.logistics = logistics;
  fields._phase = 'playing';
  fields._dynamicSystem = system;
  fields.blueprintShelf = { blueprints: [] };
  fields.grantedSalvageNames = new Set();
  fields._revealedBodies = BODY_REVEAL_BASE;
  // 自機は getter として差し込む。
  Object.defineProperty(stage, 'ship', {
    value: playerState === null ? null : { motion: { state: playerState, alive: true } },
  });
  return { stage, logistics };
}

// 撃破記録が読む面(表示名・最後の運動状態・陣形の役割・全モジュールの最大 HP の合計)だけを持つ敵機の代役。
function enemyAt(
  state: KinematicState, formationRole: FormationRole | null = null, totalModuleMaxHp = 6,
): Enemy {
  return { name: '敵機', motion: { state }, formationRole, totalModuleMaxHp } as unknown as Enemy;
}

// 回収の相手になる自機の代役。積載した素材量を数える。
function playerAt(state: KinematicState): { player: ModularShip; stowed: () => number } {
  let stowed = 0;
  const player = {
    motion: { state },
    stowMaterial: (amount: number): void => { stowed += amount; },
  } as unknown as ModularShip;
  return { player, stowed: () => stowed };
}

export function register(): void {
  test('素材ドロップ: 撃破で敵機の位置へ弾薬補給と素材ピックアップが1個ずつ出る', () => {
    const system = new TestDynamicSystem();
    const { stage } = bareStage(system);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));

    stage.recordEnemyDeath(enemyAt(enemyState, null, 6), 0, 'killed');

    assert.equal(system.all().filter(isAmmoPickup).length, 1);
    const materials = system.all().filter(isMaterialPickup);
    assert.equal(materials.length, 1);
    assert.equal(materials[0]?.materialKg, 6);
    assert.equal(materials[0]?.motion.state.t, enemyState.t);
    assert.deepEqual(materials[0]?.motion.state.r, enemyState.r);
    // 素材ピックアップの質量は持つ素材量に等しい。
    assert.equal(materials[0]?.motion.mass, 6);
  });

  test('素材ドロップ: 素材量は全モジュールの最大 HP の合計に等しい', () => {
    for (const total of [4, 12, 16]) {
      const system = new TestDynamicSystem();
      const { stage } = bareStage(system);
      const enemyState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
      stage.recordEnemyDeath(enemyAt(enemyState, null, total), 0, 'killed');
      assert.equal(system.all().filter(isMaterialPickup)[0]?.materialKg, total);
    }
  });

  test('素材ドロップ: 素材量 0 の敵からは出ない', () => {
    const system = new TestDynamicSystem();
    const { stage } = bareStage(system);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));

    stage.recordEnemyDeath(enemyAt(enemyState, null, 0), 0, 'killed');

    assert.equal(system.all().filter(isMaterialPickup).length, 0);
    // 弾薬補給だけは出る。
    assert.equal(system.all().filter(isAmmoPickup).length, 1);
  });

  test('素材ドロップ: 全モジュールの最大 HP の合計が無い敵からは出ない', () => {
    assert.equal(dropMaterialOf({}), 0);
    assert.equal(dropMaterialOf({ totalModuleMaxHp: undefined }), 0);
    assert.equal(dropMaterialOf({ totalModuleMaxHp: Number.NaN }), 0);
    assert.equal(dropMaterialOf({ totalModuleMaxHp: -3 }), 0);
    assert.equal(dropMaterialOf({ totalModuleMaxHp: 6 }), 6);
  });

  test('素材ドロップ: 自機が居ないとき素材は敵機の速度を引き継ぎ小さな乱れで散る', () => {
    const system = new TestDynamicSystem();
    const { stage } = bareStage(system);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(50, 7500, -30));

    stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');

    const pickup = system.all().filter(isMaterialPickup)[0];
    assert.ok(pickup);
    const dv = sub(pickup.motion.state.v, enemyState.v);
    assert.ok(Math.abs(dv.x) <= 1.5);
    assert.ok(Math.abs(dv.y) <= 1.5);
    assert.ok(Math.abs(dv.z) <= 1.5);
    assert.ok(len(dv) <= 1.5 * Math.sqrt(3));
  });

  test('素材ドロップ: 自機があるとき素材は自機から見た敵機の相対速度の 0.15 倍を残して飛ぶ', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7600, 0));
    const enemyState = kinematicState<'eci'>(0, v3(7000e3 + 500, 0, 0), v3(300, 7600, 0));
    const { stage } = bareStage(system, playerState);

    stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');

    const pickup = system.all().filter(isMaterialPickup)[0];
    assert.ok(pickup);
    // 乱れは成分ごとに ±1.5 m/s なので、残す量からのずれはその対角以内に収まる。
    const offset = sub(sub(pickup.motion.state.v, playerState.v), scale(sub(enemyState.v, playerState.v), 0.15));
    assert.ok(len(offset) <= 1.5 * Math.sqrt(3));
  });

  test('素材ドロップ: 焼失・衝突・離脱では素材が出ない', () => {
    const system = new TestDynamicSystem();
    const { stage } = bareStage(system);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));

    for (const cause of ['burnup', 'collision', 'despawn'] as const) {
      stage.recordEnemyDeath(enemyAt(enemyState), 0, cause);
    }

    assert.equal(system.all().filter(isMaterialPickup).length, 0);
  });

  test('素材ドロップ: 出た素材は通常の回収判定で拾えて自艦に積載される', () => {
    const system = new TestDynamicSystem();
    const { logistics } = bareStage(system);
    const dropState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    logistics.dropMaterialAt(dropState, null, 12);

    const { player, stowed } = playerAt(kinematicState<'eci'>(0, v3(7000e3 + 10, 0, 0), v3(0, 7500, 0)));
    const simSpeed = { canResupplyAmmo: false } as unknown as SimSpeedManager;

    logistics.updateLogistics(0, player, simSpeed);

    const pickups = system.all().filter(isMaterialPickup);
    assert.equal(pickups.length, 1);
    assert.equal(pickups[0]?.motion.alive, false);
    assert.equal(stowed(), 12);
    assert.deepEqual(
      system.recorded.filter(body => body.kind === 'materialPickedUp'),
      [{ kind: 'materialPickedUp', amount: 12 }],
    );
  });

  test('素材ドロップ: 回収圏の外の素材は拾われない', () => {
    const system = new TestDynamicSystem();
    const { logistics } = bareStage(system);
    const dropState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    logistics.dropMaterialAt(dropState, null, 12);

    const { player, stowed } = playerAt(kinematicState<'eci'>(0, v3(7000e3 + 500, 0, 0), v3(0, 7500, 0)));
    logistics.updateLogistics(0, player, { canResupplyAmmo: false } as unknown as SimSpeedManager);

    assert.equal(system.all().filter(isMaterialPickup)[0]?.motion.alive, true);
    assert.equal(stowed(), 0);
  });

  test('素材ドロップ: 自機から 50,000 m を超えた素材は消え、以内なら残る', () => {
    const system = new TestDynamicSystem();
    const { logistics } = bareStage(system);
    const dropState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    logistics.dropMaterialAt(dropState, null, 12);
    logistics.dropMaterialAt(
      kinematicState<'eci'>(0, v3(7000e3 + 60000, 0, 0), v3(0, 7500, 0)), null, 8,
    );

    const { player } = playerAt(kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0)));
    logistics.updateLogistics(0, player, { canResupplyAmmo: false } as unknown as SimSpeedManager);

    const pickups = system.all().filter(isMaterialPickup);
    assert.equal(pickups[0]?.motion.alive, false);
    assert.equal(pickups[1]?.motion.alive, false);
    // 遠方のものは回収ではなく遠方消滅で消える。近くのものは回収で消える。
    assert.equal(system.recorded.filter(body => body.kind === 'materialPickedUp').length, 1);
  });

  test('素材ピックアップの直列化は素材量を保ち、記録に無ければ 0 で読む', () => {
    const system = new TestDynamicSystem();
    const scene = new THREE.Scene();
    const state = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const pickup = MaterialPickup.create({ state }, scene, system.idAllocators, 12);
    const restored = MaterialPickup.deserialize(pickup.serialize(), system, scene);
    assert.equal(restored.materialKg, 12);
    assert.equal(restored.motion.mass, 12);

    // 素材量の項目が無い旧い記録は、0 で読む。
    const legacy = { ...pickup.serialize(), materialKg: undefined } as SerializedMaterialPickup;
    assert.equal(MaterialPickup.deserialize(legacy, system, scene).materialKg, 0);
  });
}
