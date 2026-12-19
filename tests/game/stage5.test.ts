// ステージ5(月補給拠点)の回帰テスト。解放条件・月軌道への配置・勝利フローを試す。
import * as assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { test } from '../harness';
import { add, len, sub, v3 } from '../../src/math/vec3';
import { addPrimaryRelative, kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import { orbitalElementsOf, stateOnOrbitAt } from '../../src/physics/elements';
import type { GamePhase, StageResult } from '../../src/game/stages/stage-types';
import { Stage4 } from '../../src/game/stages/stage4';
import { Stage5, lunarCircularState } from '../../src/game/stages/stage5';
import { ModularShip } from '../../src/game/ship/modular-ship';
import { LUNAR_MINING_RATE_KG_PER_HOUR, LunarMining, MOON_DEPOT_BASE_ID } from '../../src/game/lunar-mining';
import { RaidForecast, RAID_FORECAST_GAP_SEC, RAID_FORECAST_LEAD_SEC } from '../../src/game/raid-forecast';
import { RunMaterialStockpiles } from '../../src/game/material-stockpile';
import type { SimSpeedManager } from '../../src/game/dynamic/sim-speed-manager';
import { findStageClass, STAGE_CLASSES } from '../../src/game/stages/stage-dictionary';
import { ScoreCounter } from '../../src/game/stages/stage-utils/score-counter';
import { Logistics } from '../../src/game/stages/stage-utils/logistics';
import { SalvageCargo } from '../../src/game/stages/stage-utils/salvage-cargo';
import { RelicHunt } from '../../src/game/stages/stage-utils/relic-hunt';
import { isEnemy } from '../../src/game/dynamic/entity/enemy';
import { EntityIdAllocators } from '../../src/game/dynamic/entity/entity-id';
import { BODY_REVEAL_BASE } from '../../src/game/stages/body-reveal';
import type { CelestialBody } from '../../src/physics/celestial-body';
import type { CelestialMotion } from '../../src/physics/celestial-motion';
import type { CelestialSystem } from '../../src/game/celestial/celestial-system';
import type { DynamicEntity } from '../../src/game/dynamic/entity/dynamic-entity';
import type { EntityRegistry, SpawnRecord } from '../../src/game/dynamic/entity-registry';
import type { EntityRoster } from '../../src/game/dynamic/entity-registry';
import type { Enemy } from '../../src/game/dynamic/entity/enemy';
import type { FormationRole } from '../../src/game/dynamic/entity/entity-kind';
import type { ShipBlueprintShelf } from '../../src/game/ship/ship-blueprint';
import type { RunEventBody } from '../../src/game/run-events';

// 月の半径 [m] と重力定数 [m^3/s^2]。テストの代役の月に使う実測値。
const MOON_RADIUS = 1737400;
const MOON_MU = 4.9048695e12;
// 月低軌道の高度 [m]。ステージ5の戦域(SPEC GAME.md 2.6)。
const MOON_DEPOT_ALTITUDE = 100e3;

// エンティティを配列へ積むだけの、補給と撃破記録が受け取る台帳の最小の代役。
class TestDynamicSystem implements EntityRegistry, EntityRoster {
  public readonly idAllocators = new EntityIdAllocators();
  public readonly stockpiles = new RunMaterialStockpiles();
  public readonly recorded: RunEventBody[] = [];
  public readonly events = {
    record: (body: RunEventBody): void => { this.recorded.push(body); },
  };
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
// 差し込んだ骨組みを作り、勝敗の分岐を試す。
interface BareStageFields {
  scoreCounter: ScoreCounter;
  logistics: Logistics;
  mining: LunarMining;
  raidForecast: RaidForecast;
  _phase: GamePhase;
  _result: StageResult | null;
  _dynamicSystem: EntityRegistry & EntityRoster;
  _celestialSystem: CelestialSystem;
  _scene: THREE.Scene;
  blueprintShelf: ShipBlueprintShelf;
  grantedSalvageNames: Set<string>;
  _revealedBodies: readonly string[];
  salvageCargo: SalvageCargo;
  relicHunt: RelicHunt;
}

// 自機の運動状態だけを持つ面を差し込んだ、ステージ5の骨組み。
function bareStage5(system: TestDynamicSystem, playerState: KinematicState): Stage5 {
  const stage = Object.create(Stage5.prototype) as Stage5;
  const logistics = new Logistics(new THREE.Scene(), system, false);
  const moon = fakeMoon();
  const fields = stage as unknown as BareStageFields;
  fields.scoreCounter = new ScoreCounter();
  fields.logistics = logistics;
  fields.mining = new LunarMining();
  fields.raidForecast = new RaidForecast();
  fields._phase = 'playing';
  fields._result = null;
  fields._dynamicSystem = system;
  fields._celestialSystem = {
    findMotion: (id: string) => (id === 'moon' ? moon : null),
    celestialMotions: [moon],
  } as unknown as CelestialSystem;
  fields._scene = new THREE.Scene();
  fields.blueprintShelf = { blueprints: [] };
  fields.grantedSalvageNames = new Set();
  fields._revealedBodies = BODY_REVEAL_BASE;
  fields.salvageCargo = new SalvageCargo();
  fields.relicHunt = RelicHunt.create();
  Object.defineProperty(stage, 'ship', {
    value: { motion: { state: playerState, alive: true } },
  });
  return stage;
}

// 骨組みの襲撃予報の進行を読む。
function raidForecastOf(stage: Stage5): RaidForecast {
  return (stage as unknown as BareStageFields).raidForecast;
}

// 骨組みのステータスパネルの補助行を読む。
function subStatusOf(stage: Stage5): string | null {
  return (stage as unknown as { hudSubStatus(): string | null }).hudSubStatus();
}

// 撃破記録が読む面(表示名・最後の運動状態・陣形の役割)だけを持つ敵機の代役。
function enemyAt(state: KinematicState, formationRole: FormationRole | null = null): Enemy {
  return { name: '敵機', motion: { state }, formationRole } as unknown as Enemy;
}

// 月の運動の代役。半径と重力定数は実測値、状態は固定の値。
function fakeMoon(): CelestialMotion {
  return {
    def: { radius: MOON_RADIUS, mu: MOON_MU },
    stateAt: (t: number) => kinematicState<'eci'>(t, v3(384400e3, 0, 0), v3(0, 1022, 0)),
    positionAt: () => v3(384400e3, 0, 0),
  } as unknown as CelestialMotion;
}

export function register(): void {
  test('ステージ5の選択表示: id・ラベル・ショートカットキー', () => {
    assert.equal(Stage5.id, '5');
    assert.equal(Stage5.selectLabel, 'stage 5');
    assert.equal(Stage5.selectKey, 'Digit5');
    assert.match(Stage5.selectLockedSub ?? '', /第四ステージ/);
  });

  test('ステージ5の解放条件: ステージ4のクリアで解放', () => {
    assert.equal(Stage5.isUnlocked({}), false);
    assert.equal(Stage5.isUnlocked({ '1': 1 }), false);
    assert.equal(Stage5.isUnlocked({ '2': 1 }), false);
    assert.equal(Stage5.isUnlocked({ '4': 1 }), true);
    assert.equal(Stage5.isUnlocked({ '4': 3 }), true);
  });

  test('ステージ選択の一覧にステージ5がステージ4の次に並ぶ', () => {
    assert.equal(findStageClass('5'), Stage5);
    assert.equal(STAGE_CLASSES[STAGE_CLASSES.indexOf(Stage4) + 1], Stage5);
  });

  test('月軌道への配置: 自機は月の高度100kmの円軌道に置かれる', () => {
    const moon = fakeMoon();
    const state = lunarCircularState(moon, 0, 0);
    const moonState = moon.stateAt(0);
    const relR = sub(state.r, moonState.r);
    const relV = sub(state.v, moonState.v);
    const a = MOON_RADIUS + MOON_DEPOT_ALTITUDE;
    assert.equal(state.t, 0);
    // 月中心からの距離は軌道半径、速度は円軌道速度。
    assert.ok(Math.abs(len(relR) - a) < 1);
    assert.ok(Math.abs(len(relV) - Math.sqrt(MOON_MU / a)) < 1e-6);
  });

  test('月軌道への配置: 基地は自機と同じ軌道の前方1kmに置かれる', () => {
    const moon = fakeMoon();
    const a = MOON_RADIUS + MOON_DEPOT_ALTITUDE;
    const playerState = lunarCircularState(moon, 0, 0);
    const baseState = lunarCircularState(moon, 0, 1000 / a);
    const moonState = moon.stateAt(0);
    const playerRel = sub(playerState.r, moonState.r);
    const baseRel = sub(baseState.r, moonState.r);
    const playerRelV = sub(playerState.v, moonState.v);
    const baseRelV = sub(baseState.v, moonState.v);
    // 同じ軌道半径で、軌道上の弧長だけ前に進んでいる。慣性系の速度ベクトルは位相ぶん
    // 回るので、一致するのは速度の大きさ(同じ円軌道速度)である — 隊形は剛体的に回る。
    assert.ok(Math.abs(len(baseRel) - len(playerRel)) < 1e-3);
    assert.ok(Math.abs(len(sub(baseRel, playerRel)) - 1000) < 0.01);
    assert.ok(Math.abs(len(baseRelV) - len(playerRelV)) < 1e-9);
  });

  test('ステージ5の勝利フロー: 敵5機の撃破で勝利する', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 5; i++) stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');

    assert.equal(stage.phase, 'won');
    assert.equal(stage.result?.win, true);
  });

  test('ステージ5の勝利フロー: 残存敵がいる間は決着しない', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 4; i++) stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');

    assert.equal(stage.phase, 'playing');
    assert.equal(stage.result, null);
  });

  test('ステージ5の勝利フロー: 撃破以外の消滅も残存数から除く', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 4; i++) stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');
    stage.recordEnemyDeath(enemyAt(enemyState), 0, 'burnup');

    assert.equal(stage.phase, 'won');
  });

  test('ステージ5の月面採掘: シミュレーション時間を進めると月拠点の備蓄が増える', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);

    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), LUNAR_MINING_RATE_KG_PER_HOUR);
  });

  test('ステージ5の月面採掘: 速度パラメーターどおりに増える', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 7200, simSpeed);

    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), LUNAR_MINING_RATE_KG_PER_HOUR * 2);
  });

  test('ステージ5の月面採掘: 時刻が進まなければ増えない', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 3600, simSpeed);
    stage.update(0, 3600, simSpeed);

    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 0);
  });

  test('ステージ5の月面採掘: 拠点が無ければ備蓄は増えない', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const simSpeed = { canResupplyAmmo: false } as unknown as SimSpeedManager;
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);

    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 0);
  });

  test('ステージ5の月面採掘: 拠点が合体船に接舷中でも備蓄は増える', () => {
    const { stage, system, simSpeed } = dockedMiningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);

    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), LUNAR_MINING_RATE_KG_PER_HOUR);
    const event = system.recorded.find((body) => body.kind === 'materialStockpiled');
    assert.ok(event !== undefined && event.kind === 'materialStockpiled');
    assert.equal(event.baseId, MOON_DEPOT_BASE_ID);
    assert.equal(event.baseName, '月補給拠点');
  });

  test('ステージ5の月面採掘: 備蓄は 0 未満にならない', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);
    const withdrawn = system.stockpiles.withdraw(
      MOON_DEPOT_BASE_ID, system.stockpiles.amountOf(MOON_DEPOT_BASE_ID) + 100,
    );

    assert.equal(withdrawn, LUNAR_MINING_RATE_KG_PER_HOUR);
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 0);
  });

  test('ステージ5の月面採掘: 出来事は 10 kg ごとに記録される', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);

    const stockpiledCount = (): number =>
      system.recorded.filter((body) => body.kind === 'materialStockpiled').length;
    assert.equal(stockpiledCount(), 1);
    const event = system.recorded.find((body) => body.kind === 'materialStockpiled');
    assert.ok(event !== undefined && event.kind === 'materialStockpiled');
    assert.equal(event.baseId, MOON_DEPOT_BASE_ID);
    assert.equal(event.amount, 10);

    // 10 kg に満たないぶんだけでは、新しい出来事は記録されない。
    stage.update(0, 3600 + 1800, simSpeed);
    assert.equal(stockpiledCount(), 1);
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 15);
  });

  test('ステージ5の月面採掘: 勝利の決着で未記録の残量が最後の出来事として記録される', () => {
    const { stage, system, simSpeed } = miningStage();
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);
    stage.update(0, 3600 + 1800, simSpeed);
    // 10 kg は出来事として記録済みで、5 kg が未記録のまま残る。
    const stockpiled = (): readonly RunEventBody[] =>
      system.recorded.filter((body) => body.kind === 'materialStockpiled');
    assert.equal(stockpiled().length, 1);

    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 5; i++) stage.recordEnemyDeath(enemyAt(enemyState), 5400, 'killed');

    assert.equal(stage.phase, 'won');
    assert.equal(stockpiled().length, 2);
    const flushed = stockpiled()[1];
    assert.ok(flushed !== undefined && flushed.kind === 'materialStockpiled');
    assert.equal(flushed.baseId, MOON_DEPOT_BASE_ID);
    assert.equal(flushed.amount, 5);
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 15);
  });

  test('ステージ5の月面採掘: 敗北の決着でも未記録の残量が最後の出来事として記録される', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);
    stage.update(0, 3600 + 1800, simSpeed);
    const stockpiled = (): readonly RunEventBody[] =>
      system.recorded.filter((body) => body.kind === 'materialStockpiled');
    assert.equal(stockpiled().length, 1);

    stage.recordPlayerLost('自機を喪失した', 'surface');

    assert.equal(stage.phase, 'lost');
    assert.equal(stockpiled().length, 2);
    const flushed = stockpiled()[1];
    assert.ok(flushed !== undefined && flushed.kind === 'materialStockpiled');
    assert.equal(flushed.amount, 5);
  });

  test('ステージ5の月面採掘: 未記録の残量が無ければ決着で出来事は増えない', () => {
    const { stage, system, simSpeed } = miningStage();
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);
    const stockpiled = (): readonly RunEventBody[] =>
      system.recorded.filter((body) => body.kind === 'materialStockpiled');
    assert.equal(stockpiled().length, 1);

    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 5; i++) stage.recordEnemyDeath(enemyAt(enemyState), 3600, 'killed');

    assert.equal(stage.phase, 'won');
    assert.equal(stockpiled().length, 1);
  });

  test('ステージ5の決着: 接舷したまま決着しても寄せた備蓄は拠点の id へ戻る', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const moon = fakeMoon();
    const { entity, id } = parkedStockpileCarrier(moon, lunarCircularState(moon, 0, 0), MOON_DEPOT_BASE_ID);
    system.add(entity);
    system.stockpiles.deposit(id, 100);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 5; i++) stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');

    assert.equal(stage.phase, 'won');
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 100);
    assert.equal(system.stockpiles.amountOf(id), 0);
    assert.deepEqual(
      system.recorded.filter((body) => body.kind === 'materialStockpileSpent'),
      [{ kind: 'materialStockpileSpent', baseId: id, baseName: '戦闘船', amount: 100 }],
    );
    assert.deepEqual(
      system.recorded.filter((body) => body.kind === 'materialStockpiled'),
      [{ kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: '月補給拠点', amount: 100 }],
    );
  });

  test('ステージ5の決着: 別の拠点の備蓄は拠点の id へ戻さない', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const moon = fakeMoon();
    const { entity, id } = parkedStockpileCarrier(moon, lunarCircularState(moon, 0, 0), 'another-base');
    system.add(entity);
    system.stockpiles.deposit(id, 100);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 5; i++) stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');

    assert.equal(stage.phase, 'won');
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 0);
    assert.equal(system.stockpiles.amountOf(id), 100);
    assert.equal(system.recorded.filter((body) => body.kind === 'materialStockpileSpent').length, 0);
  });

  test('ステージ5のラン終了: 決着を経ずに終わっても寄せた備蓄は拠点の id へ戻る', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const moon = fakeMoon();
    const { entity, id } = parkedStockpileCarrier(moon, lunarCircularState(moon, 0, 0), MOON_DEPOT_BASE_ID);
    system.add(entity);
    system.stockpiles.deposit(id, 100);

    stage.onRunEnd();

    assert.equal(stage.phase, 'playing');
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 100);
    assert.equal(system.stockpiles.amountOf(id), 0);
    assert.deepEqual(
      system.recorded.filter((body) => body.kind === 'materialStockpileSpent'),
      [{ kind: 'materialStockpileSpent', baseId: id, baseName: '戦闘船', amount: 100 }],
    );
    assert.deepEqual(
      system.recorded.filter((body) => body.kind === 'materialStockpiled'),
      [{ kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: '月補給拠点', amount: 100 }],
    );
  });

  test('ステージ5のラン終了: 接舷していなければ何も起きない', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);

    stage.onRunEnd();

    assert.equal(stage.phase, 'playing');
    assert.equal(system.recorded.length, 0);
  });

  test('ステージ5のラン終了: 決着でフラッシュ済みなら二重に戻さない', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const moon = fakeMoon();
    const { entity, id } = parkedStockpileCarrier(moon, lunarCircularState(moon, 0, 0), MOON_DEPOT_BASE_ID);
    system.add(entity);
    system.stockpiles.deposit(id, 100);
    const enemyState = kinematicState<'eci'>(0, v3(7000e3, 100, -200), v3(50, 7500, -30));
    for (let i = 0; i < 5; i++) stage.scoreCounter.recordSpawnEnemy();
    for (let i = 0; i < 5; i++) stage.recordEnemyDeath(enemyAt(enemyState), 0, 'killed');
    assert.equal(stage.phase, 'won');
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 100);
    const recordedBefore = system.recorded.length;

    stage.onRunEnd();

    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 100);
    assert.equal(system.stockpiles.amountOf(id), 0);
    assert.equal(system.recorded.length, recordedBefore);
  });

  test('ステージ5のラン終了: 採掘の未記録の残量も最後の出来事として記録される', () => {
    const { stage, system, simSpeed } = miningStage();
    stage.update(0, 0, simSpeed);
    stage.update(0, 3600, simSpeed);
    stage.update(0, 3600 + 1800, simSpeed);
    // 10 kg は出来事として記録済みで、5 kg が未記録のまま残る。
    const stockpiled = (): readonly RunEventBody[] =>
      system.recorded.filter((body) => body.kind === 'materialStockpiled');
    assert.equal(stockpiled().length, 1);

    stage.onRunEnd();

    assert.equal(stage.phase, 'playing');
    assert.equal(stockpiled().length, 2);
    const flushed = stockpiled()[1];
    assert.ok(flushed !== undefined && flushed.kind === 'materialStockpiled');
    assert.equal(flushed.baseId, MOON_DEPOT_BASE_ID);
    assert.equal(flushed.amount, 5);
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 15);
  });

  test('ステージ5のラン終了: 別の拠点の備蓄は拠点の id へ戻さない', () => {
    const system = new TestDynamicSystem();
    const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
    const stage = bareStage5(system, playerState);
    const moon = fakeMoon();
    const { entity, id } = parkedStockpileCarrier(moon, lunarCircularState(moon, 0, 0), 'another-base');
    system.add(entity);
    system.stockpiles.deposit(id, 100);

    stage.onRunEnd();

    assert.equal(stage.phase, 'playing');
    assert.equal(system.stockpiles.amountOf(MOON_DEPOT_BASE_ID), 0);
    assert.equal(system.stockpiles.amountOf(id), 100);
    assert.equal(system.recorded.filter((body) => body.kind === 'materialStockpileSpent').length, 0);
  });

  test('ステージ5の襲撃予報: ステージ開始時に一団が予報され、残存敵に数えられる', () => {
    const { stage, system, simSpeed } = raidStage();
    stage.update(0, 0, simSpeed);

    const ships = raidShips(system, 'raid-1');
    assert.equal(ships.length, 3);
    assert.deepEqual(ships.map((ship) => ship.name), ['襲撃1-1', '襲撃1-2', '襲撃1-3']);
    assert.equal(stage.enemiesAppeared, 3);
    const forecasted = system.recorded.filter((body) => body.kind === 'raidForecasted');
    assert.equal(forecasted.length, 1);
    const event = forecasted[0];
    assert.ok(event !== undefined && event.kind === 'raidForecasted');
    assert.equal(event.raidKind, 'raid');
    assert.equal(event.targetName, '月補給拠点');
    assert.equal(event.size, 3);
    assert.equal(event.leadSec, RAID_FORECAST_LEAD_SEC);
    const summary = stage.nextRaidForecast();
    assert.ok(summary !== null);
    assert.equal(summary.kind, 'raid');
    assert.ok(Math.abs(summary.arrivalTime - RAID_FORECAST_LEAD_SEC) < 3600);
    const eventTime = stage.nextSimulationEventTime(0);
    assert.ok(eventTime !== null);
    assert.ok(Math.abs(eventTime - RAID_FORECAST_LEAD_SEC) < 3600);
  });

  test('ステージ5の襲撃予報: ステータスパネルに到達日時と規模が出る', () => {
    const { stage, simSpeed } = raidStage();
    assert.equal(subStatusOf(stage), null);
    stage.update(0, 0, simSpeed);

    const line = subStatusOf(stage);
    assert.ok(line !== null);
    assert.match(line, /襲撃予報/);
    assert.match(line, /月補給拠点/);
    assert.match(line, /敵3機/);
    // 元期 20115-05-14T06:00:00 の 24 時間後は 20115-05-15。
    assert.match(line, /20115-05-15/);
  });

  test('ステージ5の襲撃予報: 一団を撃破すると残存敵から減り、全滅で勝利する', () => {
    const { stage, system, simSpeed } = raidStage();
    stage.update(0, 0, simSpeed);
    const ships = raidShips(system, 'raid-1');
    assert.equal(ships.length, 3);

    ships[0]!.motion.kill();
    stage.recordEnemyDeath(ships[0]!, 0, 'killed');
    assert.equal(stage.phase, 'playing');
    assert.equal(stage.enemiesAppeared - stage.scoreCounter.kills, 2);
    const line = subStatusOf(stage);
    assert.ok(line !== null);
    assert.match(line, /敵2機/);

    ships[1]!.motion.kill();
    stage.recordEnemyDeath(ships[1]!, 0, 'killed');
    ships[2]!.motion.kill();
    stage.recordEnemyDeath(ships[2]!, 0, 'killed');
    assert.equal(stage.phase, 'won');
  });

  test('ステージ5の襲撃予報: 全滅で決着し、次の予報は48時間後', () => {
    const { stage, system, simSpeed } = raidStage();
    stage.update(0, 0, simSpeed);
    for (const ship of raidShips(system, 'raid-1')) ship.motion.kill();
    stage.update(0, 7200, simSpeed);

    assert.equal(stage.nextRaidForecast(), null);
    assert.equal(raidForecastOf(stage).currentPhase, 'idle');
    assert.equal(raidForecastOf(stage).currentNextForecastAt, 7200 + RAID_FORECAST_GAP_SEC);
    const line = subStatusOf(stage);
    assert.ok(line !== null);
    assert.match(line, /次の襲撃予報まで/);
  });

  test('ステージ5の襲撃予報: 到達時刻に交戦圏内なら到達として決着する', () => {
    const { stage, system, simSpeed, moon, setBaseState } = raidStage();
    stage.update(0, 0, simSpeed);
    const arrival = stage.nextRaidForecast()?.arrivalTime;
    assert.ok(arrival !== undefined && arrival !== null);
    const meeting = meetingStateOf(moon, arrival);
    const lead = raidShips(system, 'raid-1')[0]!;
    Object.defineProperty(lead.motion, 'state', { value: meeting, configurable: true });
    setBaseState(meeting);
    stage.applySimulationEvents(arrival);

    const arrived = system.recorded.filter((body) => body.kind === 'raidArrived');
    assert.equal(arrived.length, 1);
    const event = arrived[0];
    assert.ok(event !== undefined && event.kind === 'raidArrived');
    assert.equal(event.raidKind, 'raid');
    assert.equal(event.targetName, '月補給拠点');
    assert.equal(event.size, 3);
    assert.equal(stage.nextRaidForecast(), null);
    assert.equal(raidForecastOf(stage).currentNextForecastAt, arrival + RAID_FORECAST_GAP_SEC);
  });

  test('ステージ5の襲撃予報: 到達時刻に交戦圏の外なら未達として決着する', () => {
    const { stage, system, simSpeed, moon, setBaseState } = raidStage();
    stage.update(0, 0, simSpeed);
    const arrival = stage.nextRaidForecast()?.arrivalTime;
    assert.ok(arrival !== undefined && arrival !== null);
    const meeting = meetingStateOf(moon, arrival);
    const lead = raidShips(system, 'raid-1')[0]!;
    const farState = kinematicState<'eci'>(
      arrival, add(meeting.r, v3(100e3, 0, 0)), meeting.v,
    );
    Object.defineProperty(lead.motion, 'state', { value: farState, configurable: true });
    setBaseState(meeting);
    stage.applySimulationEvents(arrival);

    assert.equal(system.recorded.filter((body) => body.kind === 'raidArrived').length, 0);
    const missed = system.recorded.filter((body) => body.kind === 'raidMissed');
    assert.equal(missed.length, 1);
    const event = missed[0];
    assert.ok(event !== undefined && event.kind === 'raidMissed');
    assert.equal(event.raidKind, 'raid');
    assert.equal(stage.nextRaidForecast(), null);
  });

  test('ステージ5の襲撃予報: 残った一団がいれば次は増援になる', () => {
    const { stage, system, simSpeed, moon, setBaseState } = raidStage();
    stage.update(0, 0, simSpeed);
    const arrival = stage.nextRaidForecast()?.arrivalTime;
    assert.ok(arrival !== undefined && arrival !== null);
    const meeting = meetingStateOf(moon, arrival);
    const ships = raidShips(system, 'raid-1');
    Object.defineProperty(ships[0]!.motion, 'state', { value: meeting, configurable: true });
    setBaseState(meeting);
    stage.applySimulationEvents(arrival);
    // 1機を失い、2機が生き残る。
    ships[2]!.motion.kill();
    stage.update(0, arrival + RAID_FORECAST_GAP_SEC, simSpeed);

    const forecasted = system.recorded.filter((body) => body.kind === 'raidForecasted');
    assert.equal(forecasted.length, 2);
    const event = forecasted[1];
    assert.ok(event !== undefined && event.kind === 'raidForecasted');
    assert.equal(event.raidKind, 'reinforcement');
    assert.equal(event.targetName, '襲撃の一団');
    const reinforced = raidShips(system, 'raid-2');
    assert.equal(reinforced.length, 3);
    assert.deepEqual(reinforced.map((ship) => ship.name), ['増援2-1', '増援2-2', '増援2-3']);
    const summary = stage.nextRaidForecast();
    assert.ok(summary !== null);
    assert.equal(summary.kind, 'reinforcement');
  });

  test('ステージ5の襲撃予報: 予報の進行は直列化される', () => {
    const { stage, simSpeed } = raidStage();
    stage.update(0, 0, simSpeed);
    const serialized = stage.serialize().raidForecast;
    assert.ok(serialized !== undefined);
    assert.equal(serialized.phase, 'forecasted');
    assert.equal(serialized.groupId, 'raid-1');
    assert.equal(serialized.kind, 'raid');
    assert.equal(serialized.targetName, '月補給拠点');
    const restored = RaidForecast.deserialize(serialized);
    assert.equal(restored.currentPhase, 'forecasted');
    assert.equal(restored.currentGroupId, 'raid-1');
  });

  test('ステージ5の襲撃予報: 拠点が合体船に接舷中でも予報が出る', () => {
    const { stage, system, simSpeed } = dockedRaidStage();
    stage.update(0, 0, simSpeed);

    const ships = raidShips(system, 'raid-1');
    assert.equal(ships.length, 3);
    const forecasted = system.recorded.filter((body) => body.kind === 'raidForecasted');
    assert.equal(forecasted.length, 1);
    const summary = stage.nextRaidForecast();
    assert.ok(summary !== null);
    assert.equal(summary.kind, 'raid');
    assert.ok(Math.abs(summary.arrivalTime - RAID_FORECAST_LEAD_SEC) < 3600);
  });

  test('ステージ5の襲撃予報: 拠点が合体船に接舷中でも到達は生の距離で決着する', () => {
    const { stage, system, simSpeed, moon, setBaseState } = dockedRaidStage();
    stage.update(0, 0, simSpeed);
    const arrival = stage.nextRaidForecast()?.arrivalTime;
    assert.ok(arrival !== undefined && arrival !== null);
    const meeting = meetingStateOf(moon, arrival);
    const lead = raidShips(system, 'raid-1')[0]!;
    Object.defineProperty(lead.motion, 'state', { value: meeting, configurable: true });
    setBaseState(meeting);
    stage.applySimulationEvents(arrival);

    const arrived = system.recorded.filter((body) => body.kind === 'raidArrived');
    assert.equal(arrived.length, 1);
    const event = arrived[0];
    assert.ok(event !== undefined && event.kind === 'raidArrived');
    assert.equal(event.raidKind, 'raid');
    assert.equal(event.targetName, '月補給拠点');
    assert.equal(event.size, 3);
    assert.equal(stage.nextRaidForecast(), null);
  });

  test('ステージ5の襲撃予報: 拠点が合体船に接舷中でも到達時刻は合体船の軌道から求め直す', () => {
    const { stage, simSpeed, moon, setBaseState } = dockedRaidStage();
    stage.update(0, 0, simSpeed);
    const before = stage.nextRaidForecast()?.arrivalTime;
    assert.ok(before !== undefined && before !== null);
    // 合体船の軌道をずらし、予報の求め直しが新しい軌道を読むことを確かめる。
    const moved = lunarCircularState(moon, 0, 0.05);
    setBaseState(moved);
    stage.update(0, 3600, simSpeed);
    const after = stage.nextRaidForecast()?.arrivalTime;
    assert.ok(after !== undefined && after !== null);
    assert.notEqual(after, before);
  });
}

// 月補給拠点の代役。採掘の検索が読む id・名前・生存だけを持つ。軌道要素は求められない
// ので、襲撃予報は進まない。
function baseEntity(): DynamicEntity {
  return {
    id: MOON_DEPOT_BASE_ID, name: '月補給拠点',
    motion: { alive: true, orbitalElementsAround: () => null },
  } as unknown as DynamicEntity;
}

// 採掘を試すための、月補給拠点を置いたステージ5の骨組みと台帳。
function miningStage(): {
  stage: Stage5; system: TestDynamicSystem; simSpeed: SimSpeedManager;
} {
  const system = new TestDynamicSystem();
  const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
  const stage = bareStage5(system, playerState);
  system.add(baseEntity());
  const simSpeed = { canResupplyAmmo: false } as unknown as SimSpeedManager;
  return { stage, system, simSpeed };
}

// 拠点の備蓄を合体船の id の下へ寄せた代役。接舷記録が指す持ち主を持つ。
function parkedStockpileCarrier(
  moon: CelestialMotion, state: KinematicState, ownerId: string,
): { entity: DynamicEntity; id: string } {
  const current = state;
  const id = 'combat-ship';
  const ship = Object.create(ModularShip.prototype) as ModularShip;
  Object.defineProperty(ship, 'id', { value: id });
  Object.defineProperty(ship, 'motion', {
    value: {
      alive: true,
      get state(): KinematicState { return current; },
      orbitalElementsAround: (center: CelestialBody, pivot: number) =>
        orbitalElementsOf(current, center, pivot),
    },
  });
  Object.defineProperty(ship, 'connections', {
    value: {
      hasDockedVessel: (vesselId: string) => vesselId === MOON_DEPOT_BASE_ID,
      parkedStockpileOwnerIds: () => [ownerId],
    },
  });
  Object.defineProperty(ship, 'name', { value: '戦闘船' });
  return { entity: ship as unknown as DynamicEntity, id };
}

// 拠点を接舷中の合体船の代役。接舷記録に拠点の id を持ち、合体船の運動を拠点の
// 現在の運動として返す。isModularShip が通るよう ModularShip の原型から作る。
// 運動状態は差し替えられる(到達時刻の生の距離を試すため)。
function dockedBaseCarrier(moon: CelestialMotion, state: KinematicState): {
  entity: DynamicEntity; setState: (state: KinematicState) => void;
} {
  let current = state;
  const ship = Object.create(ModularShip.prototype) as ModularShip;
  Object.defineProperty(ship, 'motion', {
    value: {
      alive: true,
      get state(): KinematicState { return current; },
      orbitalElementsAround: (center: CelestialBody, pivot: number) =>
        orbitalElementsOf(current, center, pivot),
    },
  });
  Object.defineProperty(ship, 'connections', {
    value: { hasDockedVessel: (id: string) => id === MOON_DEPOT_BASE_ID },
  });
  Object.defineProperty(ship, 'name', { value: '自機' });
  return { entity: ship as unknown as DynamicEntity, setState: (next) => { current = next; } };
}

// 襲撃予報の検索が読む id・名前・生存・運動状態・軌道要素を持つ月補給拠点の代役。
// 運動状態は差し替えられる(到達時刻の生の距離を試すため)。
function raidBaseEntity(moon: CelestialMotion, state: KinematicState): {
  entity: DynamicEntity; setState: (state: KinematicState) => void;
} {
  let current = state;
  const entity = {
    id: MOON_DEPOT_BASE_ID,
    name: '月補給拠点',
    motion: {
      alive: true,
      get state(): KinematicState { return current; },
      orbitalElementsAround: (center: CelestialBody, pivot: number) =>
        orbitalElementsOf(current, center, pivot),
    },
  } as unknown as DynamicEntity;
  return { entity, setState: (next) => { current = next; } };
}

// 襲撃予報を試すための、月補給拠点を置いたステージ5の骨組みと台帳。
function raidStage(): {
  stage: Stage5; system: TestDynamicSystem; simSpeed: SimSpeedManager;
  moon: CelestialMotion; setBaseState: (state: KinematicState) => void;
} {
  const system = new TestDynamicSystem();
  const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
  const stage = bareStage5(system, playerState);
  const moon = fakeMoon();
  const { entity, setState } = raidBaseEntity(moon, lunarCircularState(moon, 0, 0));
  system.add(entity);
  const simSpeed = { canResupplyAmmo: false } as unknown as SimSpeedManager;
  return { stage, system, simSpeed, moon, setBaseState: setState };
}

// 襲撃予報を試すための、拠点を合体船に接舷させたステージ5の骨組みと台帳。
function dockedRaidStage(): {
  stage: Stage5; system: TestDynamicSystem; simSpeed: SimSpeedManager;
  moon: CelestialMotion; setBaseState: (state: KinematicState) => void;
} {
  const system = new TestDynamicSystem();
  const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
  const stage = bareStage5(system, playerState);
  const moon = fakeMoon();
  const { entity, setState } = dockedBaseCarrier(moon, lunarCircularState(moon, 0, 0));
  system.add(entity);
  const simSpeed = { canResupplyAmmo: false } as unknown as SimSpeedManager;
  return { stage, system, simSpeed, moon, setBaseState: setState };
}

// 採掘を試すための、拠点を合体船に接舷させたステージ5の骨組みと台帳。
function dockedMiningStage(): {
  stage: Stage5; system: TestDynamicSystem; simSpeed: SimSpeedManager;
} {
  const system = new TestDynamicSystem();
  const playerState = kinematicState<'eci'>(0, v3(7000e3, 0, 0), v3(0, 7500, 0));
  const stage = bareStage5(system, playerState);
  const moon = fakeMoon();
  const { entity } = dockedBaseCarrier(moon, lunarCircularState(moon, 0, 0));
  system.add(entity);
  const simSpeed = { canResupplyAmmo: false } as unknown as SimSpeedManager;
  return { stage, system, simSpeed };
}

// 攻撃グループ id が一致する敵機。
function raidShips(system: TestDynamicSystem, groupId: string): Enemy[] {
  return system.all().filter(isEnemy).filter((enemy) => enemy.attackGroupId === groupId);
}

// 拠点の軌道上の、到達時刻における会合点の状態。代役の月は動かないので、月中心相対の
// 伝播に月のその時刻の状態を足すだけでよい。
function meetingStateOf(moon: CelestialMotion, arrivalTime: number): KinematicState {
  const baseState = lunarCircularState(moon, 0, 0);
  const baseEl = orbitalElementsOf(baseState, moon, 0);
  assert.ok(baseEl !== null);
  const meetingRel = stateOnOrbitAt(baseEl, arrivalTime);
  assert.ok(meetingRel !== null);
  return addPrimaryRelative(moon.stateAt(arrivalTime), meetingRel);
}
