// Stage 5: 第五ステージ(月補給拠点)。ステージ4クリアで解放。
import { DEG_TO_RAD } from '../../math/angle';
import { Stage, STORY_EPOCH } from './stage';
import type { ClearCounts, CommonStageState, SerializedStage, StageDeps } from './stage-types';
import { KEY_MAPPING as K} from '../../input-devices/key-mapping';
import { addPrimaryRelative, kinematicState, type KinematicState} from '../../physics/kinematic-state';
import { stateFromOrbitalElements} from '../../physics/elements';
import { len, sub } from '../../math/vec3';
import { epochUnixSeconds, fmtDateTime, fmtDuration } from '../../hud-kit/format';
import { ModularShip, isModularShip } from '../ship/modular-ship';
import { createBasePreset} from '../ship/ship-presets';
import {
generateApproachingEnemy,
generateCoellipticEnemy,
generateCrossingEnemy,
generateEllipticEnemy,
generatePhasedEnemy,
} from './enemy-generator';
import { COLOR_ENEMY_ORBIT_LINE} from '../entity-line-manager';
import { LunarMining, MOON_DEPOT_BASE_ID } from '../lunar-mining';
import {
RaidForecast, type RaidForecastSummary, type RaidSpawnPlan, type SerializedRaidForecast,
} from '../raid-forecast';
import { isEnemy, type Enemy } from '../dynamic/entity/enemy';
import { ENGAGEMENT_RANGE } from '../dynamic/engagement-zone';
import type { DynamicEntity } from '../dynamic/entity/dynamic-entity';
import type { CelestialMotion} from '../../physics/celestial-motion';
import type { SimSpeedManager} from '../dynamic/sim-speed-manager';

// 月低軌道の高度 [m]。月の表面からの高度。
const MOON_DEPOT_ALTITUDE = 100e3;
// 月低軌道の傾斜角 [deg]。極軌道。
const MOON_DEPOT_INC_DEG = 90;
// 月補給拠点の基地の表示名。出来事の baseName と、基地の船名で同じ値を使う。
const MOON_DEPOT_BASE_NAME = '月補給拠点';
// 基地を置く、自機の軌道上の前方距離 [m]。
const MOON_DEPOT_BASE_AHEAD = 1000;
// 襲撃の一団の船体の色。既存の敵5機の色と区別する深い赤。
const RAID_ACCENT = 0xe60012;
// 増援の一団の船体の色。襲撃と区別する橙。
const REINFORCEMENT_ACCENT = 0xff6600;

interface SerializedStage5 extends SerializedStage {
  readonly raidForecast?: SerializedRaidForecast;
}

// 月を回る円軌道上の状態を、月中心の軌道要素から組む。nu は軌道上の位相 [rad]。
export function lunarCircularState(moon: CelestialMotion, t: number, nu: number): KinematicState {
const a = moon.def.radius + MOON_DEPOT_ALTITUDE;
const orbit = stateFromOrbitalElements(
t, a, 0, MOON_DEPOT_INC_DEG * DEG_TO_RAD, 0, 0, nu, moon.def.mu,
);
const rel = kinematicState<'primaryRel'>(t, orbit.r, orbit.v);
return addPrimaryRelative(moon.stateAt(t), rel);
}

export class Stage5 extends Stage {
public static readonly id = '5' as const;
public static readonly epoch = STORY_EPOCH;
public static readonly selectLabel = 'stage 5';
public static readonly selectSub = '【第五ステージ: 月補給拠点】 月低軌道の基地を拠点に戦う。敵5機はすべて近傍軌道に分布';
public static readonly selectLockedSub = '🔒 第四ステージをクリアすると解放';
public static readonly selectKey = 'Digit5';

// 月面採掘の進行。備蓄の作業写しと月補給拠点が揃う間だけ、備蓄へ素材を加える。
private readonly mining = new LunarMining();

// 襲撃予報の進行。ステージ開始時の最初の予報から、決着ごとの次の予報までを持つ。
private readonly raidForecast: RaidForecast;

// 襲撃予報の進行と共通の状態から組む。省いた予報は新しい進行から始まる。
private constructor(deps: StageDeps, raidForecast?: RaidForecast, ...common: CommonStageState) {
  super(deps, ...common);
  this.raidForecast = raidForecast ?? new RaidForecast();
}

// 自機と基地を月低軌道に置き、5機の敵を近傍軌道へ散らして始める。
public static create(...deps: StageDeps): Stage5 {
const stage = new Stage5(deps);
const moon = stage._celestialSystem.findMotion('moon');
if (moon === null) throw new Error('Stage5: 月が星系に無いため開始できない');
const t = stage._dynamicSystem.simTime;
const a = moon.def.radius + MOON_DEPOT_ALTITUDE;
// 自機を月低軌道に置き、その状態を基準に敵と基地を近傍軌道へ散らす
const player = stage.addPlayer({ state: lunarCircularState(moon, t, 0)});
const referenceState = player.motion.state;
// 基地は自機と同じ軌道の前方に置く。操作対象は claim しない。
const base = ModularShip.create(
{
name: MOON_DEPOT_BASE_NAME,
state: lunarCircularState(moon, t, MOON_DEPOT_BASE_AHEAD / a),
id: MOON_DEPOT_BASE_ID,
assembly: createBasePreset(),
},
stage._dynamicSystem,
stage._scene,
);
stage._dynamicSystem.add(base);
const scene = stage._scene;
const idAllocators = stage._dynamicSystem.idAllocators;
const attractors = stage._celestialSystem.celestialMotions;
stage.addEnemy(generatePhasedEnemy('LUNAR-α', referenceState, attractors, 2000, 0xff4a3d, COLOR_ENEMY_ORBIT_LINE, scene, idAllocators));
stage.addEnemy(generateCoellipticEnemy('LUNAR-β', referenceState, attractors, -3200, 3000, 0xff7a2d, COLOR_ENEMY_ORBIT_LINE, scene, idAllocators));
stage.addEnemy(generateCrossingEnemy('LUNAR-γ', referenceState, attractors, 2600, 0xe0409f, COLOR_ENEMY_ORBIT_LINE, scene, idAllocators));
stage.addEnemy(generateEllipticEnemy('LUNAR-δ', referenceState, attractors, 6000, 0xbf3dff, COLOR_ENEMY_ORBIT_LINE, scene, idAllocators));
stage.addEnemy(generatePhasedEnemy('LUNAR-ε', referenceState, attractors, 45000, 0xff2d6b, COLOR_ENEMY_ORBIT_LINE, scene, idAllocators));
stage.composeBriefing();
return stage;
}

// 直列化した形から復元する。
public static deserialize(serialized: SerializedStage5 | null,...deps: StageDeps): Stage5 {
return new Stage5(
deps,
serialized?.raidForecast == null ? undefined : RaidForecast.deserialize(serialized.raidForecast),
...Stage.deserializeCommonState(serialized, deps, Stage5.stageRules));
}

// 共通の内訳に、襲撃予報の進行を足して直列化する。
public serialize(): SerializedStage5 {
return {
...super.serialize(),
raidForecast: this.raidForecast.serialize(),
};
}

// 第四ステージのクリア実績があれば解放。
public static isUnlocked(clearCounts: ClearCounts): boolean {
return (clearCounts['4']?? 0) > 0;
}

// 開始ブリーフィングの HTML を組み立てる。
protected briefingHtml(): string {
return (
`<b>作戦目標: 敵機 ${this.enemiesAppeared} 機を全機撃破せよ</b><br>` +
`月低軌道の基地へドッキングすれば修理・建造・給油ができる — 損傷したら基地へ戻れ<br>` +
`[${K.help.label}] キーで操作方法を表示`
);
}

// 決着が確定したときの締めは、ラン終了時の締めと同じ。
protected override onDecided(): void {
  this.onRunEnd();
}

// ランが終わるとき、採掘の出来事未記録の残量を最後の出来事として記録し、拠点が
// 合体船に接舷したままなら寄せた備蓄も拠点の id へ戻す。分離で戻す機会が無いまま
// 終わると、次ランで拠点の備蓄を読めなくなる。拠点が既に無くても、作業写しへ預けた
// ぶんは残る。決着で既に締めたランでは、残量も寄せた備蓄も 0 なので何も起きない。
public override onRunEnd(): void {
  const flushKg = this.mining.takeUnrecordedKg();
  if (flushKg > 0) {
    this._dynamicSystem.events.record({
      kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: MOON_DEPOT_BASE_NAME, amount: flushKg,
    });
  }
  this.returnParkedStockpileToDepot();
}

// 拠点が合体船に接舷したまま決着したとき、合体船の id の下へ寄せた備蓄を拠点の
// id へ戻す。寄せた備蓄の持ち主が拠点だけのときに限り戻し、別の拠点の備蓄には
// 触れない。移動は出来事へ記録し、ランチャーが同フレームでスロットへ書き戻す。
private returnParkedStockpileToDepot(): void {
  const stockpiles = this._dynamicSystem.stockpiles;
  if (stockpiles === undefined) return;
  const base = this.findBase();
  if (base === null || !isModularShip(base) || base.id === MOON_DEPOT_BASE_ID) return;
  const owners = base.connections.parkedStockpileOwnerIds();
  if (owners.length !== 1 || owners[0] !== MOON_DEPOT_BASE_ID) return;
  const parked = stockpiles.amountOf(base.id);
  if (parked <= 0) return;
  const moved = stockpiles.withdraw(base.id, parked);
  if (moved <= 0) return;
  stockpiles.deposit(MOON_DEPOT_BASE_ID, moved);
  this._dynamicSystem.events.record({
    kind: 'materialStockpileSpent', baseId: base.id, baseName: base.name, amount: moved,
  });
  this._dynamicSystem.events.record({
    kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: MOON_DEPOT_BASE_NAME, amount: moved,
  });
}

// 1フレーム分、月面採掘と襲撃予報と補給ロジスティクスを進める。採掘と予報は自機の
// 有無によらない基地の設備なので、補給の前に進める。
public update(_dt: number, simTime: number, simSpeed: SimSpeedManager): void {
this.advanceMining(simTime);
this.advanceRaidForecast(simTime);
const player = this.ship;
if (!player) return;

this.logistics.updateLogistics(simTime, player, simSpeed);
}

// 襲撃・増援の予報の要約。表示と自動ワープが読む。
public override nextRaidForecast(): RaidForecastSummary | null {
return this.raidForecast.summary;
}

// 襲撃・増援の到達時刻を、シミュレーションのイベント時刻として返す。予報が無ければ null。
public override nextSimulationEventTime(_simTime: number): number | null {
return this.raidForecast.currentArrivalTime;
}

// 到達時刻に達した一団の決着を、その時点の生の距離で判定する。交戦圏内なら到達、外なら未達。
// どちらでも一団は通常の敵として残り、次の予報は決着から48時間後。
public override applySimulationEvents(simTime: number): void {
const forecast = this.raidForecast;
if (forecast.currentPhase !== 'forecasted') return;
const arrivalTime = forecast.currentArrivalTime;
if (arrivalTime === null || simTime < arrivalTime) return;
const kind = forecast.currentKind;
const targetName = forecast.currentTargetName;
if (kind === null || targetName === null) {
forecast.resolve(simTime);
return;
}
const groupShips = this.raidGroupShips(forecast.currentGroupId);
const target = kind === 'reinforcement'
? this.raidGroupShips(forecast.currentReinforcedGroupId)[0] ?? null
: this.findBase();
const groupLead = groupShips[0];
if (groupLead === undefined || target === null) {
forecast.resolve(simTime);
return;
}
const arrived = len(sub(groupLead.motion.state.r, target.motion.state.r)) <= ENGAGEMENT_RANGE;
this._dynamicSystem.events.record({
kind: arrived ? 'raidArrived' : 'raidMissed',
raidKind: kind,
targetName,
size: groupShips.length,
});
forecast.resolve(simTime);
}

// ステータスパネルに出す襲撃予報の行。予報が無ければ次の予報までの残りを示す。
protected override hudSubStatus(): string | null {
const forecast = this.raidForecast;
const simTime = this._dynamicSystem.simTime;
const summary = forecast.summary;
if (summary !== null) {
const targetName = forecast.currentTargetName ?? MOON_DEPOT_BASE_NAME;
const size = this.raidGroupShips(forecast.currentGroupId).length;
const label = summary.kind === 'raid' ? '襲撃予報' : '増援予報';
const arrivalDate = fmtDateTime(epochUnixSeconds(Stage5.epoch) + summary.arrivalTime);
const remain = fmtDuration(
Math.max(0, summary.arrivalTime - simTime), Math.max(0, summary.arrivalTime - simTime),
);
return `${label}: ${targetName}へ 敵${size}機 到達 ${arrivalDate}（あと${remain}）`;
}
const nextIn = forecast.currentNextForecastAt - simTime;
if (nextIn <= 0) return null;
return `次の襲撃予報まで あと${fmtDuration(nextIn, nextIn)}`;
}

// 襲撃予報を simTime まで進める。予報の発行・決着・到達時刻の求め直しは RaidForecast が
// 持ち、ここでは軌道要素と実体の往復だけを受け持つ。
private advanceRaidForecast(simTime: number): void {
const moon = this._celestialSystem.findMotion('moon');
if (moon === null) return;
const base = this.findBase();
if (base === null) return;
const baseElements = base.motion.orbitalElementsAround(moon, simTime);
if (baseElements === null) return;
const groupShips = this.raidGroupShips(this.raidForecast.currentGroupId);
const groupElements = groupShips.length === 0 ? null
: groupShips[0]!.motion.orbitalElementsAround(moon, simTime);
const reinforcedShips = this.raidGroupShips(this.raidForecast.currentReinforcedGroupId);
const reinforcedGroupElements = reinforcedShips.length === 0 ? null
: reinforcedShips[0]!.motion.orbitalElementsAround(moon, simTime);
const result = this.raidForecast.advanceTo({
simTime, moon, baseName: MOON_DEPOT_BASE_NAME, baseElements,
groupAliveCount: groupShips.length, groupElements, reinforcedGroupElements,
});
if (result.spawn !== null) this.spawnRaidGroup(result.spawn);
if (result.forecasted !== null) {
this._dynamicSystem.events.record({
kind: 'raidForecasted', raidKind: result.forecasted.kind,
targetName: result.forecasted.targetName, size: result.forecasted.size,
leadSec: result.forecasted.leadSec,
});
}
}

// 予報が発行した一団を実体化する。3機とも接近軌道上に置き、残存敵に数える。
private spawnRaidGroup(plan: RaidSpawnPlan): void {
const scene = this._scene;
const idAllocators = this._dynamicSystem.idAllocators;
const accent = plan.kind === 'raid' ? RAID_ACCENT : REINFORCEMENT_ACCENT;
for (const ship of plan.ships) {
this.addEnemy(generateApproachingEnemy(
ship.name, ship.state, accent, accent,
null, scene, idAllocators, plan.groupId,
));
}
}

// 月補給拠点の現在の実体。直接見つからなければ、拠点を接舷中の船で解決する。
// 合体船の運動が、そのまま拠点の現在の運動である。
private findBase(): DynamicEntity | null {
const entities = this._dynamicSystem.all();
const direct = entities.find(
(entity) => entity.id === MOON_DEPOT_BASE_ID && entity.motion.alive,
);
if (direct !== undefined) return direct;
for (const entity of entities) {
if (!isModularShip(entity) || !entity.motion.alive) continue;
if (entity.connections.hasDockedVessel(MOON_DEPOT_BASE_ID)) return entity;
}
return null;
}

// 攻撃グループ id が一致する生存中の敵機。id が無ければ空。
private raidGroupShips(groupId: string | null): readonly Enemy[] {
if (groupId === null) return [];
return this._dynamicSystem.all().filter(isEnemy).filter(
(enemy) => enemy.attackGroupId === groupId && enemy.motion.alive,
);
}

// 月面採掘を simTime まで進め、掘った素材を月補給拠点の備蓄へ加える。備蓄の作業写しが
// 無ければ掘った素材の行き先が無く、拠点が無ければ採掘の設備が無いので、どちらかが
// 欠ければ進めない。出来事は量がまとまってから記録する。
private advanceMining(simTime: number): void {
const stockpiles = this._dynamicSystem.stockpiles;
if (stockpiles === undefined) return;
const base = this.findBase();
if (base === null) return;
const depositedKg = this.mining.advanceTo(simTime);
if (depositedKg > 0) stockpiles.deposit(MOON_DEPOT_BASE_ID, depositedKg);
const recordKg = this.mining.takeRecordKg();
if (recordKg > 0) {
this._dynamicSystem.events.record({
kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: MOON_DEPOT_BASE_NAME, amount: recordKg,
});
}
}
}
