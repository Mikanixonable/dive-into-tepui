// 航行指令の求解セッション。目標・送る艦・制約から遷移候補を解いて一覧ウィンドウへ出し、
// 選ばれた候補を命令キュー経由で艦の計画へ書き込む。求解ウィンドウが開いているあいだは、
// 候補の最早出発時刻の手前までしか simTime を進めない時刻バリアを公開する。
// 中断した指令があれば「解き直す/取り消す」の問いかけも出す。
import { planTransfers, type TransferCandidate } from '../../physics/transfer-planner';
import { planRendezvous, type TerminalProfile } from './terminal-rendezvous';
import { aliveCombatTarget } from '../dynamic/entity/combat-target';
import { isEnemy } from '../dynamic/entity/enemy';
import { deltaVBudget, effectiveExhaustVelocity } from '../../physics/rocket';
import { strongestAttractor } from '../../physics/attractor';
import type { CommandQueue } from '../command-queue';
import type { ControlSelection } from '../control-selection';
import type { EntityRoster } from '../dynamic/entity-registry';
import type { SimSpeedManager } from '../dynamic/sim-speed-manager';
import type { SimSpeedCommands } from '../dynamic/sim-speed-commands';
import type { CelestialBodies } from '../celestial/celestial-bodies';
import type { OverlayManager } from '../../hud-kit/overlay-manager';
import type { ConfirmationOverlay } from '../../hud-kit/windows/confirmation-overlay';
import { isModularShip, type ModularShip } from '../ship/modular-ship';
import type { OrbitSlotRegistry } from './orbit-slot-registry';
import type { OrbitSlotCatalogAccess } from './orbit-slot-family';
import { navigationTargetNameOf, transferTargetOf } from './transfer-target';
import { failedNavigationCommandShips } from './navigation-command-failure';
import { commitTransferCandidate } from './transfer-command';
import { NavigationCommandWindow } from '../hud/windows/navigation-command-window';
import type { NavigationCommandGoal } from '../plan/plan';

// 敵への会合は交戦圏外の待機点で、味方艦・基地への会合はドッキング手前の接近点で終える
// (SPEC/PLAN.md「航行指令」)。いずれも終端到達点までの距離 [m]。
const STANDOFF_DISTANCE = 40_000;
const APPROACH_DISTANCE = 200;

// 時刻バリアが simTime を止める、最早の出発時刻の手前の余裕 [s]。
// planTransfers の最早出発(出発までの最小猶予)より小さい値なので、開いた直後に
// 即座に時刻が止まることはない。
const SOLVE_TIME_MARGIN = 10;

export class NavigationCommand {
  private window: NavigationCommandWindow | null = null;
  // 求解済みの候補と、それを出した時点の出発側。ウィンドウを閉じるとクリアする。
  private candidates: readonly TransferCandidate[] = [];
  private ship: ModularShip | null = null;
  private targetId: string | null = null;
  private solvedSimTime = 0;
  private deltaVLimit: number | null = null;
  // 中断の問いかけを開いている艦。開いているあいだ同じ艦を再検出しない。
  private promptingShip: ModularShip | null = null;

  // roster は目標を個体へ解決するための名簿、notify は解決できない理由を伝える先、
  // simTimeOf は求解の出発時刻を読む口。confirmation は中断の問いかけに使う共有の確認窓。
  // simSpeedManager は失敗した指令の到着へ向けた自動ワープを確かめる先、simSpeedCommands は
  // その自動ワープを解除する命令を列へ積む口。
  public constructor(
    private readonly commands: CommandQueue,
    private readonly celestialBodies: CelestialBodies,
    private readonly roster: EntityRoster,
    private readonly controlSelection: ControlSelection,
    private readonly orbitSlots: OrbitSlotRegistry,
    private readonly slotCatalog: OrbitSlotCatalogAccess | null,
    private readonly overlayManager: OverlayManager,
    private readonly notify: (message: string) => void,
    private readonly simTimeOf: () => number,
    private readonly confirmation: ConfirmationOverlay,
    private readonly simSpeedManager: SimSpeedManager,
    private readonly simSpeedCommands: SimSpeedCommands,
  ) {}

  // 求解ウィンドウが開いているあいだに simTime が越えてはいけない上限 [simTime s]。
  // 適用できる候補が無い・ウィンドウが閉じていれば null(制限なし)。
  public get simTimeLimit(): number | null {
    if (this.window === null || this.candidates.length === 0) return null;
    let earliest = Infinity;
    for (const candidate of this.candidates) earliest = Math.min(earliest, candidate.departAt);
    return earliest - SOLVE_TIME_MARGIN;
  }

  // 対象 targetId(表示名 name)への航行指令を組むウィンドウを開く。
  // 送る艦は操作対象で、健全なコックピットを持つ ModularShip のときだけ開く。
  public open(targetId: string | null, name: string): void {
    if (this.window !== null) this.window.close();
    const controlled = this.controlSelection.current;
    if (controlled === null || !isModularShip(controlled) || !controlled.healthyCockpit) {
      this.notify('航行指令を出せる艦を操作していません');
      return;
    }
    if (targetId === null) {
      this.notify('目標が選ばれていません');
      return;
    }
    const simTime = this.simTimeOf();
    const target = transferTargetOf(
      targetId, this.celestialBodies, this.roster.all(), this.orbitSlots, this.slotCatalog, simTime,
    );
    if (target === null) {
      this.notify(`${name} は航行指令の目標にできません`);
      return;
    }
    this.openFor(controlled, { targetId, maxDeltaV: null }, name, this.availableDeltaV(controlled));
  }

  // 対象 targetId(表示名 targetName)への求解窓を、艦 ship へ向けて開く。
  // inputValue は Δv 上限欄の初期表示で、goal.maxDeltaV が最初の求解に使う上限になる。
  private openFor(
    ship: ModularShip, goal: NavigationCommandGoal, targetName: string, inputValue: number | null,
  ): void {
    if (this.window !== null) this.window.close();
    this.ship = ship;
    this.targetId = goal.targetId;
    this.deltaVLimit = goal.maxDeltaV;
    this.window = new NavigationCommandWindow(
      this.overlayManager, targetName, ship.name, inputValue,
      {
        onSolve: (maxDeltaV) => {
          this.deltaVLimit = maxDeltaV;
          this.solve();
        },
        onChoose: (candidate) => this.apply(candidate),
        onClose: () => this.clear(),
      },
    );
    this.solve();
  }

  // 艦が今使える Δv [m/s]。推力・燃料が無い(または求まらない)なら null。
  private availableDeltaV(ship: ModularShip): number | null {
    const consumption = ship.totalFuelConsumptionRate * ship.mainFuelMassPerUnit();
    const exhaustVel = effectiveExhaustVelocity(ship.totalThrust, consumption);
    if (!(exhaustVel > 0) || !isFinite(exhaustVel)) return null;
    const budget = deltaVBudget(exhaustVel, ship.motion.mass, ship.totalFuel * ship.mainFuelMassPerUnit());
    return budget > 0 ? budget : null;
  }

  // 現在の制約で候補を解き直し、一覧へ反映する。
  private solve(): void {
    const ship = this.ship;
    const window = this.window;
    if (ship === null || window === null || this.targetId === null) return;
    const simTime = this.simTimeOf();
    const target = transferTargetOf(
      this.targetId, this.celestialBodies, this.roster.all(), this.orbitSlots, this.slotCatalog, simTime,
    );
    const center = strongestAttractor(ship.motion.state.r, this.celestialBodies.celestialMotions, simTime);
    this.solvedSimTime = simTime;
    // 個体への会合は終端誘導つき(敵=待機点、味方・基地=接近点)、天体・軌道標識への
    // 投入は位相点そのものへ向かう。
    const entity = aliveCombatTarget(this.roster.all(), this.targetId);
    const profile: TerminalProfile | null = entity === null ? null
      : isEnemy(entity) ? { kind: 'standoff', distance: STANDOFF_DISTANCE }
      : { kind: 'approach', distance: APPROACH_DISTANCE };
    const constraints = { maxDeltaV: this.deltaVLimit ?? undefined };
    this.candidates = target === null
      ? []
      : profile === null
        ? planTransfers(ship.motion.state, center, target, constraints)
        : planRendezvous(ship.motion.state, center, target, profile, constraints);
    window.render(this.candidates, simTime);
  }

  // 選ばれた候補を、艦の計画へ書き込み自動操縦へ切り替える命令として積み、ウィンドウを畳む。
  // 目標と制約も計画へ残し、中断からの解き直しに備える。
  private apply(candidate: TransferCandidate): void {
    const ship = this.ship;
    const targetId = this.targetId;
    if (ship === null || targetId === null) return;
    const goal: NavigationCommandGoal = { targetId, maxDeltaV: this.deltaVLimit };
    this.commands.submit(() => commitTransferCandidate(ship, candidate, goal));
    this.notify(`${ship.name} に遷移を設定しました`);
    this.window?.close();
  }

  // 毎フレーム呼ぶ。進行中の指令の目標が消滅していれば失敗として止める。
  // 開いた時点の艦か目標が失われていればウィンドウを畳む。
  // ウィンドウが開いていなければ、中断した指令を持つ艦へ問いかけを出す。
  public sync(): void {
    this.failVanishedTargetCommands();
    if (this.window !== null) {
      if (this.targetId === null) return;
      if (this.controlSelection.current !== this.ship) {
        this.window.close();
        return;
      }
      if (transferTargetOf(
        this.targetId, this.celestialBodies, this.roster.all(), this.orbitSlots,
        this.slotCatalog, this.solvedSimTime,
      ) === null) {
        this.window.close();
      }
      return;
    }
    if (this.promptingShip !== null) return;
    const interrupted = this.findInterruptedShip();
    if (interrupted === null) return;
    this.promptInterrupt(interrupted);
  }

  // 進行中の指令のうち目標が消滅したものを失敗として止める。失敗した指令の到着へ向けて
  // 自動ワープ中だった場合は、そのワープも解除する。記録を消した指令は次の走査で
  // 検出されないので、二重に失敗しない。
  private failVanishedTargetCommands(): void {
    for (const ship of failedNavigationCommandShips(
      this.roster.all(), this.celestialBodies, this.orbitSlots, this.slotCatalog, this.simTimeOf(),
    )) {
      const arrival = ship.plan.navigationCommandArrival;
      this.failCommand(ship);
      if (arrival !== null && this.simSpeedManager.isAutoWarpingTo(arrival)) {
        this.simSpeedCommands.cancelAutoWarp();
      }
    }
  }

  // 目標の消滅による指令の失敗。目標と到着の記録を消し、指令を止める。ノード列は残る。
  private failCommand(ship: ModularShip): void {
    ship.plan.cancelNavigationCommand();
    this.notify(`${ship.name} の航行指令の目標が消滅したため、指令は失敗しました`);
  }

  // 中断した指令を持つ艦。手動入力・手編集は操作対象の艦にしか起きないが、
  // 記録を持つ艦は操作対象とは限らないので名簿から探す。
  private findInterruptedShip(): ModularShip | null {
    for (const entity of this.roster.all()) {
      if (isModularShip(entity) && entity.plan.interruptedNavigationCommand !== null) return entity;
    }
    return null;
  }

  // 中断した指令の問いかけを出す。問いかけを出した時点で中断の記録を消費し、
  // 回答はクロージャへ残した目標と制約で行う。取り消すと指令は無くなるが、
  // 計画のノード列は手動の計画として残る。
  private promptInterrupt(ship: ModularShip): void {
    const goal = ship.plan.interruptedNavigationCommand;
    if (goal === null) return;
    ship.plan.cancelNavigationCommand();
    this.promptingShip = ship;
    this.confirmation.open(
      {
        title: '航行指令が中断しました',
        message: `${ship.name} への航行指令が中断しました。同じ目標へ解き直して再開しますか。取り消すと指令は無くなりますが、計画のノード列は残ります。`,
        confirmLabel: '再開する（解き直す）',
        cancelLabel: '取り消す',
      },
      (resume) => {
        this.promptingShip = null;
        if (resume) this.resume(ship, goal);
        else this.notify(`${ship.name} の航行指令を取り消しました`);
      },
    );
  }

  // 中断した指令を、同じ目標・同じ制約で現在状態から解き直す。
  // 目標が消滅していれば指令は失敗として止まる。
  private resume(ship: ModularShip, goal: NavigationCommandGoal): void {
    if (!ship.healthyCockpit) {
      this.notify(`${ship.name} は航行指令を出せる状態ではありません`);
      return;
    }
    const target = transferTargetOf(
      goal.targetId, this.celestialBodies, this.roster.all(),
      this.orbitSlots, this.slotCatalog, this.simTimeOf(),
    );
    if (target === null) {
      this.failCommand(ship);
      return;
    }
    const name = navigationTargetNameOf(
      goal.targetId, this.celestialBodies, this.roster.all(), this.orbitSlots,
    ) ?? goal.targetId;
    this.openFor(ship, goal, name, goal.maxDeltaV);
  }

  // 開いている求解の状態をクリアする。ウィンドウの onClose 経路で呼ぶ。
  private clear(): void {
    this.window = null;
    this.candidates = [];
    this.ship = null;
    this.targetId = null;
  }

  // ウィンドウを畳み、以後の呼び出しを無効にする。
  public dispose(): void {
    this.window?.close();
  }
}
