// シミュレーション速度(「ワープ」と呼ぶ)の段と、指定した時刻まで自動的に加速する自動ワープ。
import type { KinematicState } from '../../physics/kinematic-state';
import { NODE_APPROACH_LEAD } from '../plan/plan';
import type { RunEventSink } from '../run-events';

// 選べるワープ倍率の段。
export const SIM_SPEED_LEVELS = [1, 4, 16, 64, 256, 1024, 4096, 16384, 65536, 131072, 524288, 2097152, 8388608, 33554432];
// 推進・射撃・交戦圏・敵AIが有効な最大タイムワープ。
export const MAX_PHYS_SIM_SPEED = 4;

// 自動ワープは、残り時間 / AUTOWARP_MARGIN 以下の最大の段を選ぶ。
const AUTOWARP_MARGIN = 2;

// 時間加速の直列化した形。
export interface SerializedSimSpeedManager {
  // SIM_SPEED_LEVELS の添字。
  readonly levelIdx: number;
  // 自動ワープの到達時刻 [simTime s]。自動ワープ中でなければ null。
  readonly autoWarpUntil: number | null;
}

export class SimSpeedManager {
  // events は段の変更を記録する先。levelIdx から後ろは加速の段と自動ワープの到達時刻で、省いたものは
  // 等倍・自動ワープなしで始める。
  private constructor(
    private readonly events: RunEventSink,
    private levelIdx = 0,
    private autoWarpUntil: number | null = null,
  ) {}

  // 等倍・自動ワープなしで始める。
  public static create(events: RunEventSink): SimSpeedManager {
    return new SimSpeedManager(events);
  }

  // 直列化した時間加速を復元する。
  public static deserialize(serialized: SerializedSimSpeedManager, events: RunEventSink): SimSpeedManager {
    return new SimSpeedManager(events, serialized.levelIdx, serialized.autoWarpUntil);
  }

  // 直列化した形へ変換する。
  public serialize(): SerializedSimSpeedManager {
    return { levelIdx: this.levelIdx, autoWarpUntil: this.autoWarpUntil };
  }

  // 現在のワープ倍率。
  public get simSpeed(): number {
    return SIM_SPEED_LEVELS[this.levelIdx]!;
  }

  // 自動ワープ中かどうか。
  public get isAutoWarping(): boolean {
    return this.autoWarpUntil !== null;
  }

  // 自動ワープが時刻 time を目指しているかどうか。目指す時刻は開始時に渡した値そのものと比べる。
  public isAutoWarpingTo(time: number): boolean {
    return this.autoWarpUntil === time;
  }

  // 自動ワープの到達時刻までの残りシミュレーション時間 [s]。自動ワープ中でなければ null。
  public remainingSimulationSeconds(simTime: number): number | null {
    if (this.autoWarpUntil === null) return null;
    return Math.max(0, this.autoWarpUntil - simTime);
  }

  // 現在のワープ倍率で自機の行動(推進・射撃・姿勢制御指令)と敵の射撃が成立するかどうか。
  public get canShipAct(): boolean {
    return this.simSpeed <= MAX_PHYS_SIM_SPEED;
  }

  // 現在のワープ倍率で交戦圏が存在するかどうか。
  public get canEngage(): boolean {
    return this.simSpeed <= MAX_PHYS_SIM_SPEED;
  }

  // 現在のワープ倍率で補給を投入してよいかどうか。等倍のときだけ投入する根拠は SPEC/GAME.md「8. 補給」。
  public get canResupply(): boolean {
    return this.simSpeed === 1;
  }

  // ワープ段を1つ下げる(step = -1)か上げる(step = 1)。上下限を超える変更は無視する。
  public shift(step: -1 | 1): void {
    const next = this.levelIdx + step;
    if (next < 0 || next >= SIM_SPEED_LEVELS.length) return;
    this.setSpeed(SIM_SPEED_LEVELS[next]!);
  }

  // 時間加速倍率を speed へ差し替え、自動ワープを解除する。SIM_SPEED_LEVELS に無い倍率は無視する。
  public setSpeed(speed: number): void {
    const next = SIM_SPEED_LEVELS.indexOf(speed);
    if (next < 0 || next === this.levelIdx) return;
    this.cancelAutoWarp();
    this.levelIdx = next;
    this.events.record({ kind: 'simSpeedChanged', speed: this.simSpeed, shipActs: this.canShipAct });
  }

  // simTime を現在時刻として、時刻 time が自動ワープで目指せる未来かどうか。
  public canAutoWarpTo(time: number, simTime: number): boolean {
    return isFinite(time) && time > simTime + NODE_APPROACH_LEAD;
  }

  // 未来の時刻 time まで自動ワープし、始められたかを返す。既に到達窓へ入った時刻は受け付けない。
  public startAutoWarpTo(time: number, simTime: number): boolean {
    if (!this.canAutoWarpTo(time, simTime)) return false;
    this.autoWarpUntil = time;
    return true;
  }

  // 自動ワープを解除する。
  public cancelAutoWarp(): void {
    this.autoWarpUntil = null;
  }

  // 直近の出来事(マニューバノードか襲撃・増援の到達か航行指令の到着)までの自動ワープをトグルする。
  // 直近の出来事が無ければ、起こせなかったこととその理由だけを記録する。
  public toggleAutoWarpToNextEvent(
    firstNode: KinematicState | null, stageEventTime: number | null,
    navigationCommandTime: number | null, simTime: number,
  ): void {
    // 自動ワープ中なら解除する。解除は出来事が無くても行う
    if (this.isAutoWarping) {
      this.cancelAutoWarp();
      this.events.record({ kind: 'autoWarpCancelled' });
      return;
    }
    const candidates: { readonly time: number; readonly target: 'node' | 'nextEvent' | 'navigationCommand' }[] = [];
    const nodeTime = firstNode?.t ?? null;
    if (nodeTime !== null) candidates.push({ time: nodeTime, target: 'node' });
    if (stageEventTime !== null) candidates.push({ time: stageEventTime, target: 'nextEvent' });
    if (navigationCommandTime !== null) candidates.push({ time: navigationCommandTime, target: 'navigationCommand' });
    let earliest: (typeof candidates)[number] | null = null;
    for (const candidate of candidates) {
      if (earliest === null || candidate.time < earliest.time) earliest = candidate;
    }
    if (earliest === null) {
      this.events.record({ kind: 'autoWarpUnavailable', reason: 'noEvent' });
      return;
    }
    if (this.startAutoWarpTo(earliest.time, simTime)) {
      this.events.record({ kind: 'autoWarpStarted', target: earliest.target });
    } else {
      this.events.record({
        kind: 'autoWarpUnavailable', reason: earliest.target === 'node' ? 'nodePassed' : 'eventPassed',
      });
    }
  }

  // 残り時間に応じてシミュレーション速度を自動的に段階調整し、
  // 実行の窓に入ったら等倍へ戻して解除する。
  public update(simTime: number): void {
    if (this.autoWarpUntil === null) return;
    const tRem = this.autoWarpUntil - simTime;
    if (tRem <= NODE_APPROACH_LEAD) {
      this.autoWarpUntil = null;
      this.levelIdx = 0;
      // 解除した直後に段を選び直すと、等倍へ戻した段を同じフレームで上書きしてしまう。
      return;
    }
    let idx = 0;
    for (let i = 0; i < SIM_SPEED_LEVELS.length; i++) {
      if (SIM_SPEED_LEVELS[i]! <= tRem / AUTOWARP_MARGIN) idx = i;
    }
    this.levelIdx = idx;
  }

  // 自動ワープが解除されるまでの残り実時間 [s] の見積り。自動ワープ中でなければ null。段は残り時間と
  // ともに下がるので、update() と同じ段選択のもとで段ごとの区間を積算する。
  public estimatedRealSecondsToWarpEnd(simTime: number): number | null {
    if (this.autoWarpUntil === null) return null;
    let tRem = this.autoWarpUntil - simTime;
    if (tRem <= NODE_APPROACH_LEAD) return 0;
    let realSec = 0;
    // 高い段から順に、その段で過ごす区間の実時間を足す
    for (let i = SIM_SPEED_LEVELS.length - 1; i >= 0; i--) {
      const s = SIM_SPEED_LEVELS[i]!;
      if (s > tRem / AUTOWARP_MARGIN) continue;
      const lowerBound = Math.max(NODE_APPROACH_LEAD, s * AUTOWARP_MARGIN);
      if (tRem <= lowerBound) continue;
      realSec += (tRem - lowerBound) / s;
      tRem = lowerBound;
    }
    return realSec;
  }
}
