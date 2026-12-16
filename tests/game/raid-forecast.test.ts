// 襲撃予報(ステージ3)の回帰テスト。接近軌道の組み立て・到達時刻の検索・予報の進行を試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { len, sub, v3 } from '../../src/math/vec3';
import { addPrimaryRelative, kinematicState, type KinematicState } from '../../src/physics/kinematic-state';
import {
  orbitalElementsOf, stateFromOrbitalElements, stateOnOrbitAt, type OrbitalElements,
} from '../../src/physics/elements';
import type { CelestialMotion } from '../../src/physics/celestial-motion';
import {
  findClosestApproachTime, planApproachSpawn, RaidForecast,
  RAID_FORECAST_GAP_SEC, RAID_FORECAST_LEAD_SEC, RAID_GROUP_SIZE,
  type RaidForecastInput,
} from '../../src/game/raid-forecast';

// 月の半径 [m] と重力定数 [m^3/s^2]。テストの代役の月に使う実測値。
const MOON_RADIUS = 1737400;
const MOON_MU = 4.9048695e12;
// 月低軌道の高度 [m]。ステージ3の戦域(SPEC GAME.md 2.6)。
const MOON_DEPOT_ALTITUDE = 100e3;
// 拠点の軌道半径 [m]。
const BASE_RADIUS = MOON_RADIUS + MOON_DEPOT_ALTITUDE;

// 月の運動の代役。半径と重力定数は実測値、状態は固定の値。
function fakeMoon(): CelestialMotion {
  return {
    def: { radius: MOON_RADIUS, mu: MOON_MU },
    stateAt: (t: number) => kinematicState<'eci'>(t, v3(384400e3, 0, 0), v3(0, 1022, 0)),
  } as unknown as CelestialMotion;
}

// 月を回る円軌道の軌道要素。nu は軌道上の位相 [rad]。
function circularElements(moon: CelestialMotion, t: number, nu: number, radius: number): OrbitalElements {
  const rel = stateFromOrbitalElements(t, radius, 0, Math.PI / 2, 0, 0, nu, moon.def.mu);
  const state = addPrimaryRelative(
    moon.stateAt(t), kinematicState<'primaryRel'>(t, rel.r, rel.v),
  );
  const elements = orbitalElementsOf(state, moon, t);
  assert.ok(elements !== null);
  return elements;
}

// 拠点の円軌道要素。ステージ3と同じ極軌道。
function baseElements(moon: CelestialMotion, t = 0): OrbitalElements {
  return circularElements(moon, t, 0, BASE_RADIUS);
}

// 予報の進行へ渡す入力。省いたものは既定の値。
function forecastInput(
  moon: CelestialMotion, overrides: Partial<RaidForecastInput> = {},
): RaidForecastInput {
  return {
    simTime: 0,
    moon,
    baseName: '月補給拠点',
    baseElements: baseElements(moon),
    groupAliveCount: 0,
    groupElements: null,
    reinforcedGroupElements: null,
    ...overrides,
  };
}

// 計画から先頭機(編隊の中央、ずれ無し)の軌道要素を求める。
function leadElements(moon: CelestialMotion, state: KinematicState, t: number): OrbitalElements {
  const elements = orbitalElementsOf(state, moon, t);
  assert.ok(elements !== null);
  return elements;
}

export function register(): void {
  test('襲撃予報の接近軌道: 生成した一団は到達時刻に拠点の位置へ会合する', () => {
    const moon = fakeMoon();
    const baseEl = baseElements(moon);
    const arrivalTime = RAID_FORECAST_LEAD_SEC;
    const plan = planApproachSpawn(baseEl, moon, 0, arrivalTime, 1, 'raid', '月補給拠点');
    assert.ok(plan !== null);
    assert.equal(plan.groupId, 'raid-1');
    assert.equal(plan.ships.length, RAID_GROUP_SIZE);

    // 先頭機の軌道要素を到達時刻まで進めると、拠点の到達時刻の位置と一致する。
    const groupEl = leadElements(moon, plan.ships[1]!.state, 0);
    const groupAt = stateOnOrbitAt(groupEl, arrivalTime);
    const baseAt = stateOnOrbitAt(baseEl, arrivalTime);
    assert.ok(groupAt !== null && baseAt !== null);
    assert.ok(len(sub(groupAt.r, baseAt.r)) < 1);
  });

  test('襲撃予報の接近軌道: 一団は予報の時点で拠点から 2000 km 以上離れている', () => {
    const moon = fakeMoon();
    const baseEl = baseElements(moon);
    const plan = planApproachSpawn(baseEl, moon, 0, RAID_FORECAST_LEAD_SEC, 1, 'raid', '月補給拠点');
    assert.ok(plan !== null);
    const baseAt = stateOnOrbitAt(baseEl, 0);
    assert.ok(baseAt !== null);
    const baseEci = addPrimaryRelative(moon.stateAt(0), baseAt);
    const lead = plan.ships[1]!.state;
    const separation = len(sub(lead.r, baseEci.r));
    assert.ok(separation > 2000e3 && separation < 3000e3);
  });

  test('襲撃予報の接近軌道: 編隊の機体間隔は 200 m', () => {
    const moon = fakeMoon();
    const baseEl = baseElements(moon);
    const plan = planApproachSpawn(baseEl, moon, 0, RAID_FORECAST_LEAD_SEC, 1, 'raid', '月補給拠点');
    assert.ok(plan !== null);
    const [first, second, third] = plan.ships;
    assert.ok(first !== undefined && second !== undefined && third !== undefined);
    assert.ok(Math.abs(len(sub(first.state.r, second.state.r)) - 200) < 1);
    assert.ok(Math.abs(len(sub(second.state.r, third.state.r)) - 200) < 1);
    assert.equal(first.name, '襲撃1-1');
    assert.equal(second.name, '襲撃1-2');
    assert.equal(third.name, '襲撃1-3');
  });

  test('襲撃予報の到達時刻: 設計した会合の近くを返す', () => {
    const moon = fakeMoon();
    const baseEl = baseElements(moon);
    const plan = planApproachSpawn(baseEl, moon, 0, RAID_FORECAST_LEAD_SEC, 1, 'raid', '月補給拠点');
    assert.ok(plan !== null);
    const groupEl = leadElements(moon, plan.ships[1]!.state, 0);
    const found = findClosestApproachTime(baseEl, groupEl, 0, 7 * 86400);
    assert.ok(found !== null);
    assert.ok(Math.abs(found - RAID_FORECAST_LEAD_SEC) < 3600);
    const groupAt = stateOnOrbitAt(groupEl, found);
    const baseAt = stateOnOrbitAt(baseEl, found);
    assert.ok(groupAt !== null && baseAt !== null);
    assert.ok(len(sub(groupAt.r, baseAt.r)) <= 30e3);
  });

  test('襲撃予報の到達時刻: 会合しない軌道では予報は出ない', () => {
    const moon = fakeMoon();
    const baseEl = baseElements(moon);
    const plan = planApproachSpawn(baseEl, moon, 0, RAID_FORECAST_LEAD_SEC, 1, 'raid', '月補給拠点');
    assert.ok(plan !== null);
    const groupEl = leadElements(moon, plan.ships[1]!.state, 0);
    // 拠点の軌道を 1000 km 上げると、一団の軌道とは交戦圏に入らない。
    const raisedBaseEl = circularElements(moon, 0, 0, BASE_RADIUS + 1000e3);
    const found = findClosestApproachTime(raisedBaseEl, groupEl, 0, 7 * 86400);
    assert.equal(found, null);
  });

  test('襲撃予報の進行: ステージ開始時に最初の予報が出る', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    const result = forecast.advanceTo(forecastInput(moon));

    assert.ok(result.spawn !== null);
    assert.equal(result.spawn.groupId, 'raid-1');
    assert.equal(result.spawn.kind, 'raid');
    assert.equal(result.spawn.targetName, '月補給拠点');
    assert.equal(result.spawn.arrivalTime, RAID_FORECAST_LEAD_SEC);
    assert.ok(result.forecasted !== null);
    assert.equal(result.forecasted.kind, 'raid');
    assert.equal(result.forecasted.size, RAID_GROUP_SIZE);
    assert.equal(result.forecasted.leadSec, RAID_FORECAST_LEAD_SEC);
    assert.equal(forecast.currentPhase, 'forecasted');
    const summary = forecast.summary;
    assert.ok(summary !== null);
    assert.equal(summary.kind, 'raid');
    assert.equal(summary.arrivalTime, RAID_FORECAST_LEAD_SEC);
  });

  test('襲撃予報の進行: 予報のあいだ到達時刻を軌道から求め直す', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    const issued = forecast.advanceTo(forecastInput(moon));
    assert.ok(issued.spawn !== null);
    const groupEl = leadElements(moon, issued.spawn.ships[1]!.state, 0);
    const result = forecast.advanceTo(forecastInput(moon, {
      simTime: 3600, groupAliveCount: 3, groupElements: groupEl,
    }));
    assert.equal(result.spawn, null);
    assert.equal(result.forecasted, null);
    const arrival = forecast.currentArrivalTime;
    assert.ok(arrival !== null);
    assert.ok(Math.abs(arrival - RAID_FORECAST_LEAD_SEC) < 3600);
  });

  test('襲撃予報の進行: 拠点の軌道が変わって会合しなくなると予報が消える', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    const issued = forecast.advanceTo(forecastInput(moon));
    assert.ok(issued.spawn !== null);
    const groupEl = leadElements(moon, issued.spawn.ships[1]!.state, 0);
    const raisedBaseEl = circularElements(moon, 3600, 0, BASE_RADIUS + 1000e3);
    forecast.advanceTo(forecastInput(moon, {
      simTime: 3600, baseElements: raisedBaseEl, groupAliveCount: 3, groupElements: groupEl,
    }));
    assert.equal(forecast.currentArrivalTime, null);
    assert.equal(forecast.summary, null);
    // 予報は消えても決着はしない。一団が残っているあいだ次の予報は出ない。
    assert.equal(forecast.currentPhase, 'forecasted');
    assert.equal(forecast.currentGroupId, 'raid-1');
  });

  test('襲撃予報の進行: 全滅で決着し、48時間後に次の予報が出る', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    const issued = forecast.advanceTo(forecastInput(moon));
    assert.ok(issued.spawn !== null);
    const groupEl = leadElements(moon, issued.spawn.ships[1]!.state, 0);
    forecast.advanceTo(forecastInput(moon, {
      simTime: 7200, groupAliveCount: 0, groupElements: groupEl,
    }));
    assert.equal(forecast.currentPhase, 'idle');
    assert.equal(forecast.currentNextForecastAt, 7200 + RAID_FORECAST_GAP_SEC);

    const tooEarly = forecast.advanceTo(forecastInput(moon, {
      simTime: 7200 + RAID_FORECAST_GAP_SEC - 1, groupAliveCount: 0,
    }));
    assert.equal(tooEarly.spawn, null);

    const next = forecast.advanceTo(forecastInput(moon, {
      simTime: 7200 + RAID_FORECAST_GAP_SEC, groupAliveCount: 0,
    }));
    assert.ok(next.spawn !== null);
    assert.equal(next.spawn.groupId, 'raid-2');
    assert.equal(next.spawn.kind, 'raid');
  });

  test('襲撃予報の進行: 残った一団がいれば次は増援で、その一団へ会合する', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    const issued = forecast.advanceTo(forecastInput(moon));
    assert.ok(issued.spawn !== null);
    const raidEl = leadElements(moon, issued.spawn.ships[1]!.state, 0);
    // 到達で決着するが、一団は生き残る。
    forecast.resolve(RAID_FORECAST_LEAD_SEC);
    const reinforced = forecast.advanceTo(forecastInput(moon, {
      simTime: RAID_FORECAST_LEAD_SEC + RAID_FORECAST_GAP_SEC,
      groupAliveCount: 2, groupElements: raidEl,
    }));
    assert.ok(reinforced.spawn !== null);
    assert.equal(reinforced.spawn.groupId, 'raid-2');
    assert.equal(reinforced.spawn.kind, 'reinforcement');
    assert.equal(reinforced.spawn.targetName, '襲撃の一団');
    assert.equal(reinforced.spawn.ships[1]!.name, '増援2-2');

    // 増援の先頭機は到達時刻に、残った襲撃の一団の位置へ会合する。
    const arrival = reinforced.spawn.arrivalTime;
    const newEl = leadElements(moon, reinforced.spawn.ships[1]!.state, RAID_FORECAST_LEAD_SEC + RAID_FORECAST_GAP_SEC);
    const newAt = stateOnOrbitAt(newEl, arrival);
    const oldAt = stateOnOrbitAt(raidEl, arrival);
    assert.ok(newAt !== null && oldAt !== null);
    assert.ok(len(sub(newAt.r, oldAt.r)) < 1);
  });

  test('襲撃予報の進行: 拠点が無ければ予報は出ない', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    const result = forecast.advanceTo(forecastInput(moon, { baseElements: null }));
    assert.equal(result.spawn, null);
    assert.equal(forecast.currentPhase, 'idle');
  });

  test('襲撃予報の進行: 直列化と復元で予報の状態が保たれる', () => {
    const moon = fakeMoon();
    const forecast = new RaidForecast();
    forecast.advanceTo(forecastInput(moon));
    const restored = RaidForecast.deserialize(forecast.serialize());
    assert.equal(restored.currentPhase, 'forecasted');
    assert.equal(restored.currentGroupId, 'raid-1');
    assert.equal(restored.currentKind, 'raid');
    assert.equal(restored.currentTargetName, '月補給拠点');
    assert.equal(restored.currentNextForecastAt, 0);
    // 到達時刻は派生値で、復元直後は次の進行で求め直す。
    assert.equal(restored.currentArrivalTime, null);

    const fresh = RaidForecast.deserialize(null);
    assert.equal(fresh.currentPhase, 'idle');
    assert.equal(fresh.currentNextForecastAt, 0);
  });
}
