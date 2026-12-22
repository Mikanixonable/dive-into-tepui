// 襲撃予報 — ステージ3の月補給拠点へ向かう敵の一団の予報と、その到達の進行。
// SPEC GAME.md §2.9。一団は予報の時点で接近軌道上に現れ、到達時刻は会合する軌道要素の
// 最接近で決まる。増援は既に存在する一団の軌道へ会合する。軌道要素だけを読む葉モジュールで、
// 実体の生成と出来事の記録はステージ3が行う。
import { TWO_PI } from '../math/angle';
import {
  keplerPeriod, positionOnOrbit, stateOnOrbitAt, timeSincePeriapsis, trueAnomalyFromMean,
  velocityOnOrbit, type OrbitalElements,
} from '../physics/elements';
import { addPrimaryRelative, kinematicState, type KinematicState } from '../physics/kinematic-state';
import { SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../physics/time';
import { cross, len, norm, scale, sub } from '../math/vec3';
import type { CelestialMotion } from '../physics/celestial-motion';
import { ENGAGEMENT_RANGE } from './dynamic/engagement-zone';

// 予報のリード時間 [s]。予報から到達までのシミュレーション時間。
export const RAID_FORECAST_LEAD_SEC = 24 * SECONDS_PER_HOUR;
// 前の一団の決着から次の予報までの間隔 [s]。
export const RAID_FORECAST_GAP_SEC = 48 * SECONDS_PER_HOUR;
// 一団の機数。
export const RAID_GROUP_SIZE = 3;
// 接近軌道の遠地点を会合点の半径より下げる量 [m]。一団はこのぶん小さい軌道で標的を追う。
const APPROACH_DROP_M = 20e3;
// 編隊の機体間隔 [m]。軌道上の弧長でずらす。
const RAID_FORMATION_SPACING_M = 200;
// 到達時刻の検索範囲 [s]。設計上の会合(24時間後)と次の拍動(~5日後)を覆う。
const ARRIVAL_SEARCH_HORIZON_SEC = 7 * SECONDS_PER_DAY;
// 到達時刻の検索の刻み数。接近時の距離のうねり(約2時間周期)を十分に刻む。
const ARRIVAL_SEARCH_SAMPLES = 1000;

// 一団の種別。襲撃は拠点を、増援は既に存在する一団を標的とする。
export type RaidKind = 'raid' | 'reinforcement';

// 表示と自動ワープが読む予報の要約。到達時刻と種別。
export interface RaidForecastSummary {
  readonly kind: RaidKind;
  readonly arrivalTime: number;
}

// 一団の生成指示。予報の発行時にステージ3が実体化する。
export interface RaidSpawnPlan {
  readonly groupId: string;
  readonly kind: RaidKind;
  readonly targetName: string;
  readonly arrivalTime: number;
  readonly ships: readonly RaidSpawnShip[];
}

// 生成する1機の名前と初期状態。
interface RaidSpawnShip {
  readonly name: string;
  readonly state: KinematicState;
}

// 予報の進行。idle は一団が無く次の予報を待つ状態、forecasted は一団が予報され到達を待つ状態。
type RaidPhase = 'idle' | 'forecasted';

// 予報の進行を1フレーム進める入力。
export interface RaidForecastInput {
  readonly simTime: number;
  readonly moon: CelestialMotion;
  readonly baseName: string;
  // 拠点の軌道要素。拠点が無ければ予報を出せない。
  readonly baseElements: OrbitalElements | null;
  // 現行の一団の生存機数。予報が無い間は、前の決着で残った一団の生存機数を入れる。
  readonly groupAliveCount: number;
  // 現行の一団の先頭機の軌道要素。予報が無い間は、前の決着で残った一団のもの。
  readonly groupElements: OrbitalElements | null;
  // 増援先の一団の先頭機の軌道要素。増援の予報のあいだだけ要る。
  readonly reinforcedGroupElements: OrbitalElements | null;
}

// 予報の進行を1フレーム進めた結果。発行した予報があれば生成指示と表示内容を返す。
interface RaidForecastAdvance {
  readonly spawn: RaidSpawnPlan | null;
  readonly forecasted: RaidForecastIssued | null;
}

// 発行した予報の表示内容。
interface RaidForecastIssued {
  readonly kind: RaidKind;
  readonly targetName: string;
  readonly size: number;
  readonly leadSec: number;
}

// 予報の直列化した形。到達時刻は軌道から求め直す派生値なので保存しない。
export interface SerializedRaidForecast {
  readonly phase: RaidPhase;
  readonly nextForecastAt: number;
  readonly raidCount: number;
  readonly groupId: string | null;
  readonly reinforcedGroupId: string | null;
  readonly kind: RaidKind | null;
  readonly targetName: string | null;
}

// 2つの軌道要素の、fromTime から horizonSec のあいだの最初の最接近の時刻。最接近の距離が
// 交戦圏の半径を超えるときは null。軌道要素からのケプラー伝播だけで求める。
export function findClosestApproachTime(
  a: OrbitalElements, b: OrbitalElements, fromTime: number, horizonSec: number,
): number | null {
  const step = horizonSec / ARRIVAL_SEARCH_SAMPLES;
  const distances: number[] = [];
  for (let i = 0; i <= ARRIVAL_SEARCH_SAMPLES; i++) {
    const d = distanceAt(a, b, fromTime + i * step);
    if (d === null) return null;
    distances.push(d);
  }
  for (let i = 1; i < ARRIVAL_SEARCH_SAMPLES; i++) {
    const d = distances[i]!;
    if (d <= distances[i - 1]! && d <= distances[i + 1]!) {
      const refined = refineClosestApproach(a, b, fromTime + (i - 1) * step, fromTime + (i + 1) * step);
      if (refined.distance <= ENGAGEMENT_RANGE) return refined.time;
    }
  }
  const last = distances[ARRIVAL_SEARCH_SAMPLES]!;
  if (last <= distances[ARRIVAL_SEARCH_SAMPLES - 1]!) {
    const refined = refineClosestApproach(
      a, b, fromTime + (ARRIVAL_SEARCH_SAMPLES - 1) * step, fromTime + ARRIVAL_SEARCH_SAMPLES * step,
    );
    if (refined.distance <= ENGAGEMENT_RANGE) return refined.time;
  }
  return null;
}

// 2つの軌道要素の時刻 t における相対距離 [m]。中心天体の運動は相対距離で相殺される。
function distanceAt(a: OrbitalElements, b: OrbitalElements, t: number): number | null {
  const sa = stateOnOrbitAt(a, t);
  const sb = stateOnOrbitAt(b, t);
  if (sa === null || sb === null) return null;
  return len(sub(sa.r, sb.r));
}

// 区間 [lo, hi] の中の最接近を黄金分割で絞る。区間内に極小が1つある前提。
function refineClosestApproach(
  a: OrbitalElements, b: OrbitalElements, lo: number, hi: number,
): { readonly time: number; readonly distance: number } {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - ratio * (hi - lo);
  let x2 = lo + ratio * (hi - lo);
  let d1 = distanceAt(a, b, x1) ?? Infinity;
  let d2 = distanceAt(a, b, x2) ?? Infinity;
  while (hi - lo > 1) {
    if (d1 > d2) {
      lo = x1;
      x1 = x2;
      d1 = d2;
      x2 = lo + ratio * (hi - lo);
      d2 = distanceAt(a, b, x2) ?? Infinity;
    } else {
      hi = x2;
      x2 = x1;
      d2 = d1;
      x1 = hi - ratio * (hi - lo);
      d1 = distanceAt(a, b, x1) ?? Infinity;
    }
  }
  const time = (lo + hi) / 2;
  return { time, distance: distanceAt(a, b, time) ?? Infinity };
}

// 標的の軌道要素 targetElements へ、arrivalTime に会合する一団の接近軌道と生成状態を組む。
// 一団の軌道は会合点で標的の軌道に遠地点で接する楕円で、会合点が遠地点になる。
export function planApproachSpawn(
  targetElements: OrbitalElements, moon: CelestialMotion,
  forecastTime: number, arrivalTime: number, groupNo: number, kind: RaidKind, targetName: string,
): RaidSpawnPlan | null {
  const meeting = stateOnOrbitAt(targetElements, arrivalTime);
  if (meeting === null) return null;
  const mu = targetElements.center.def.mu;
  const rMeet = len(meeting.r);
  const aNew = rMeet - APPROACH_DROP_M;
  if (!(aNew > 0)) return null;
  const eNew = rMeet / aNew - 1;
  // 近地点方向は会合点の反対向き。遠地点が会合点になる。
  const pHat = scale(norm(meeting.r), -1);
  const groupElements: OrbitalElements = {
    a: aNew,
    e: eNew,
    p: aNew * (1 - eNew * eNew),
    incDeg: targetElements.incDeg,
    period: keplerPeriod(aNew, mu),
    pHat,
    qHat: cross(targetElements.hHat, pHat),
    hHat: targetElements.hHat,
    phaseRef: { t: arrivalTime, nu: Math.PI },
    center: targetElements.center,
    centerState: moon.stateAt(arrivalTime),
  };
  const moonStateAtForecast = moon.stateAt(forecastTime);
  const ships: RaidSpawnShip[] = [];
  for (let i = 0; i < RAID_GROUP_SIZE; i++) {
    const offset = (i - (RAID_GROUP_SIZE - 1) / 2) * RAID_FORMATION_SPACING_M;
    const state = spawnShipState(groupElements, moonStateAtForecast, forecastTime, offset);
    if (state === null) return null;
    ships.push({ name: raidShipName(kind, groupNo, i), state });
  }
  return { groupId: `raid-${groupNo}`, kind, targetName, arrivalTime, ships };
}

// 一団の機名。襲撃は「襲撃1-1」、増援は「増援1-1」の形で、一団の番号で区別する。
function raidShipName(kind: RaidKind, groupNo: number, index: number): string {
  return `${kind === 'raid' ? '襲撃' : '増援'}${groupNo}-${index + 1}`;
}

// 接近軌道上の、予報時刻 t における1機の状態。軌道上の弧長 offset だけずらす。
function spawnShipState(
  groupElements: OrbitalElements, moonState: KinematicState, t: number, alongTrackOffset: number,
): KinematicState | null {
  const phaseRef = groupElements.phaseRef;
  if (phaseRef === null) return null;
  const n = TWO_PI / groupElements.period;
  const meanAnomaly = n * (timeSincePeriapsis(groupElements, phaseRef.nu) + (t - phaseRef.t));
  const nu = trueAnomalyFromMean(meanAnomaly, groupElements.e);
  const r = len(positionOnOrbit(groupElements, nu));
  const shiftedNu = nu + alongTrackOffset / r;
  const rel = kinematicState<'primaryRel'>(
    t, positionOnOrbit(groupElements, shiftedNu), velocityOnOrbit(groupElements, shiftedNu),
  );
  return addPrimaryRelative(moonState, rel);
}

// 襲撃予報の進行。予報の発行・全滅による決着・到達時刻の求め直しを持つ。
export class RaidForecast {
  // 到達時刻は直近の進行で求め直した派生値で、直列化しない。
  private arrivalTime: number | null = null;

  // 進行はコンストラクタで受ける。省いたものは新しい予報の初期値から始まる。
  public constructor(
    private phase: RaidPhase = 'idle',
    private nextForecastAt = 0,
    private raidCount = 0,
    private groupId: string | null = null,
    private reinforcedGroupId: string | null = null,
    private kind: RaidKind | null = null,
    private targetName: string | null = null,
  ) { }

  // 直列化した進行から復元する。欠けた記録は新しい予報の初期値から始める。
  public static deserialize(serialized: SerializedRaidForecast | null): RaidForecast {
    if (serialized === null) return new RaidForecast();
    return new RaidForecast(
      serialized.phase, serialized.nextForecastAt, serialized.raidCount,
      serialized.groupId, serialized.reinforcedGroupId, serialized.kind, serialized.targetName,
    );
  }

  public get currentPhase(): RaidPhase { return this.phase; }
  public get currentKind(): RaidKind | null { return this.kind; }
  public get currentGroupId(): string | null { return this.groupId; }
  public get currentReinforcedGroupId(): string | null { return this.reinforcedGroupId; }
  public get currentTargetName(): string | null { return this.targetName; }
  public get currentArrivalTime(): number | null { return this.arrivalTime; }
  public get currentNextForecastAt(): number { return this.nextForecastAt; }

  // 表示と自動ワープが読む予報の要約。予報が無ければ null。
  public get summary(): RaidForecastSummary | null {
    if (this.phase !== 'forecasted' || this.kind === null || this.arrivalTime === null) return null;
    return { kind: this.kind, arrivalTime: this.arrivalTime };
  }

  // 予報を input の simTime まで進める。発行した予報があれば生成指示と表示内容を返す。
  public advanceTo(input: RaidForecastInput): RaidForecastAdvance {
    const { simTime } = input;
    if (this.phase === 'forecasted') {
      if (input.groupAliveCount <= 0) {
        this.resolve(simTime);
        return { spawn: null, forecasted: null };
      }
      this.arrivalTime = this.searchArrival(input);
      return { spawn: null, forecasted: null };
    }
    if (simTime < this.nextForecastAt) return { spawn: null, forecasted: null };
    const kind: RaidKind = input.groupAliveCount > 0 ? 'reinforcement' : 'raid';
    const targetElements = kind === 'raid' ? input.baseElements : input.groupElements;
    if (targetElements === null) return { spawn: null, forecasted: null };
    const targetName = kind === 'raid'
      ? input.baseName
      : `${this.kind === 'raid' ? '襲撃' : '増援'}の一団`;
    const arrivalTime = simTime + RAID_FORECAST_LEAD_SEC;
    const groupNo = this.raidCount + 1;
    const spawn = planApproachSpawn(
      targetElements, input.moon, simTime, arrivalTime, groupNo, kind, targetName,
    );
    if (spawn === null) return { spawn: null, forecasted: null };
    this.raidCount = groupNo;
    this.reinforcedGroupId = kind === 'reinforcement' ? this.groupId : null;
    this.groupId = spawn.groupId;
    this.kind = kind;
    this.targetName = targetName;
    this.arrivalTime = arrivalTime;
    this.phase = 'forecasted';
    return {
      spawn,
      forecasted: { kind, targetName, size: RAID_GROUP_SIZE, leadSec: RAID_FORECAST_LEAD_SEC },
    };
  }

  // 一団の決着を記録する。次の予報は決着から RAID_FORECAST_GAP_SEC 後。
  public resolve(simTime: number): void {
    this.phase = 'idle';
    this.nextForecastAt = simTime + RAID_FORECAST_GAP_SEC;
    this.reinforcedGroupId = null;
    this.targetName = null;
    this.arrivalTime = null;
  }

  // 進行を直列化した形へ変換する。
  public serialize(): SerializedRaidForecast {
    return {
      phase: this.phase,
      nextForecastAt: this.nextForecastAt,
      raidCount: this.raidCount,
      groupId: this.groupId,
      reinforcedGroupId: this.reinforcedGroupId,
      kind: this.kind,
      targetName: this.targetName,
    };
  }

  // 現行の予報の到達時刻を、現行の軌道要素から求め直す。会合しなくなれば null。
  private searchArrival(input: RaidForecastInput): number | null {
    const targetElements = this.kind === 'reinforcement'
      ? input.reinforcedGroupElements : input.baseElements;
    if (targetElements === null || input.groupElements === null) return null;
    return findClosestApproachTime(
      targetElements, input.groupElements, input.simTime, ARRIVAL_SEARCH_HORIZON_SEC,
    );
  }
}
