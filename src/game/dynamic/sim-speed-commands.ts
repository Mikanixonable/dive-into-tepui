// 時間加速へ外から出せる命令の口と、それを列へ積む実装(R3)。
import type { CommandQueue } from '../command-queue';
import type { KinematicState } from '../../physics/kinematic-state';
import type { PresentationSimSpeed } from '../presentation-ports';

// 時間加速の段と自動ワープを外から変える命令。受け付けるだけで、適用は次の進行の位相。
export interface SimSpeedCommands {
  // 時間加速の倍率を speed へ差し替える。
  setSpeed(speed: number): void;
  // 時間加速の段を1つ下げる(step = -1)か上げる(step = 1)。
  shift(step: -1 | 1): void;
  // simTime を現在時刻として、時刻 time までの自動ワープを始める。目指せる時刻かどうかは
  // SimSpeedManager.canAutoWarpTo で先に確かめる。
  startAutoWarpTo(time: number, simTime: number): void;
  // 進行中の自動ワープを解除する。
  cancelAutoWarp(): void;
  // 直近の出来事(マニューバノードか襲撃・増援の到達か航行指令の到着)までの自動ワープをトグルする。
  // 出来事が無ければ、起こせなかったことを記録する。
  toggleAutoWarpToNextEvent(
    firstNode: KinematicState | null, stageEventTime: number | null,
    navigationCommandTime: number | null, simTime: number,
  ): void;
}

// manager への命令を queue へ積む口を組む。
export function simSpeedCommands(queue: CommandQueue, manager: PresentationSimSpeed): SimSpeedCommands {
  return {
    setSpeed: (speed) => queue.submit(() => manager.setSpeed(speed)),
    shift: (step) => queue.submit(() => manager.shift(step)),
    startAutoWarpTo: (time, simTime) => queue.submit(() => { manager.startAutoWarpTo(time, simTime); }),
    cancelAutoWarp: () => queue.submit(() => manager.cancelAutoWarp()),
    toggleAutoWarpToNextEvent: (firstNode, stageEventTime, navigationCommandTime, simTime) => queue.submit(
      () => manager.toggleAutoWarpToNextEvent(firstNode, stageEventTime, navigationCommandTime, simTime)),
  };
}
