import { LoadingProgress } from '../game/loading-progress';
import { Run } from '../run/run';
import { KEY_MAPPING as K } from '../input-devices/key-mapping';
import { ResultScreen, type RunTransitions } from './result-screen';
import { findStageClass } from '../game/stages/stage-dictionary';
import { selectStage } from './stage-select';
import { showLoading, hideLoading, setLoadingProgress } from './loading-overlay';
import { showFatalError } from './fatal-error';
import { forcesTitle, layoutSmoke, requestedStageId } from './launch-query';
import { BlueprintShelf } from './save/blueprint-shelf';
import { SALVAGE_BLUEPRINTS } from '../game/ship/ship-salvage-blueprints';
import { applyStockpileEvents, type StockpileEvent } from '../game/material-stockpile';
import type { SerializedGame } from '../game/game';
import type { RunEvent } from '../game/run-events';
import type { PageDevices } from '../run/page-devices';
import type { FrameSections, SyncSectionId } from '../game/frame-sections';
import type { ViewOptionsSettings } from '../game/view/view-options-settings';
import type { ThemePalette } from '../theme';
import type { CurrentGameSource } from './save-browser/save-browser';
import type { HudShell } from '../hud-kit/hud-shell';
import type { Stage } from '../game/stages/stage';
import type { GamePhase, RunOptions, RunStats, StageClass, StageResult } from '../game/stages/stage-types';
import { BODY_REVEAL_BASE } from '../game/stages/body-reveal';
import { StageRecords, FORECAST_LOSS_STREAK, bestDetailHtml, type BestComparison } from './stage-records';
import type { UnlockManager } from './unlock-manager';
import type { SaveSlots } from './save/save-slots';
import type { SnapshotService } from './save/snapshot-service';
import type { AutoSave } from './save/autosave';
import type { GraphicsSettingsData } from '../render/graphics-settings';
import type { RenderStyle } from '../render/render-style';
import type { SettingValue } from '../settings/setting-value';
import type { TdbJulianDate } from '../physics/time';

// アクティブスロットの直近の周回がまだ終わっておらず、そのステージが今も選択可能(ロック解除済み・
// 選択画面から隠されていない)なら、そのステージクラスを返す。再開できなければ null。
function resumableStageClass(unlockManager: UnlockManager, slots: SaveSlots): StageClass | null {
  const lastRun = slots.activeSlot()?.lastRun ?? null;
  if (lastRun === null || lastRun.ended) return null;
  const stageClass = findStageClass(lastRun.stageId);
  if (stageClass === null || stageClass.hiddenFromSelect || !unlockManager.isUnlocked(stageClass.id)) return null;
  return stageClass;
}

// セーブに含まれない StageResult の代わりに、決着した phase から見出しだけを組む。
function fallbackResult(phase: GamePhase): StageResult {
  return {
    win: phase !== 'lost', title: null, detailHtml: '結果の記録がありません', stats: null, lossCause: null,
  };
}

// 周回の遷移(起動・再出撃・タイトル復帰・スナップショットのロード・スロット切替)を担う。
// 今動いている周回の Run を保持し、遷移のたびに捨てて作り直す。
export class Launcher implements RunTransitions, CurrentGameSource {
  private readonly resultScreen: ResultScreen;
  private readonly blueprintShelf: BlueprintShelf;
  // ステージごとのベストと連敗。ランを跨いで保たれる。
  private readonly stageRecords = new StageRecords();
  private run: Run | null = null;
  private launchedStage: StageClass | null = null;
  // 今動いている周回を始めたセーブスロット。備蓄の出来事の書き戻し先で、切り替えた
  // 先のスロットではない — スロット切替では endRun の時点で既に切り替わっている。
  private runSlotId: string | null = null;
  // 遷移中に再入すると、組み立て中の Run が dispose されないまま取り残される。
  private transitioning = false;

  // 今動いている周回。周回が無ければ null。
  public get current(): Run | null { return this.run; }

  // ラン跨ぎの持ち物と、ランを起こすときに読む設定を受け取り、結果画面を組む。viewOptions は
  // マップ・天球の表示設定と表示パネルのタブの選択、themePalette は選ばれている配色。
  public constructor(
    private readonly shell: HudShell,
    private readonly devices: PageDevices,
    private readonly viewOptions: ViewOptionsSettings,
    private readonly themePalette: SettingValue<ThemePalette>,
    private readonly sections: FrameSections,
    private readonly syncSections: FrameSections<SyncSectionId>,
    private readonly unlockManager: UnlockManager,
    private readonly slots: SaveSlots,
    private readonly snapshotService: SnapshotService,
    private readonly autoSave: AutoSave,
    private readonly graphics: SettingValue<GraphicsSettingsData>,
    private readonly renderStyle: SettingValue<RenderStyle>,
  ) {
    this.resultScreen = new ResultScreen(shell, this);
    this.blueprintShelf = new BlueprintShelf(slots);
  }

  // 遷移は1つずつ。遷移中に重なった呼び出しは捨て、遷移の失敗は画面に出して旗を戻す。
  private withTransition(work: () => Promise<unknown>): Promise<void> {
    if (this.transitioning) return Promise.resolve();
    this.transitioning = true;
    return work()
      .then(() => undefined)
      .catch((err) => this.fail(err))
      .finally(() => { this.transitioning = false; });
  }

  // 起動時の遷移。始めるステージを決めて Run を起こし、失敗したら画面に出す。
  public start(): Promise<void> {
    return this.withTransition(async () => {
      const { stageClass, startEpoch } = await this.resolveStage();
      await this.startRun(stageClass, undefined, startEpoch);
    });
  }

  // 始めるステージを決める。?title=1 なら選択画面、?stage= があればそのステージ、どちらも無ければ
  // アクティブスロットの終わっていない周回を再開し、それも無ければ選択画面で選ばせる。
  private async resolveStage(): Promise<{ stageClass: StageClass; startEpoch?: TdbJulianDate }> {
    if (!forcesTitle()) {
      const fromParam = findStageClass(requestedStageId());
      if (fromParam !== null) return { stageClass: fromParam };
      const resumed = resumableStageClass(this.unlockManager, this.slots);
      if (resumed !== null) return { stageClass: resumed };
    }
    return this.selectStageScreen();
  }

  // 選択画面を出し、選ばれたステージクラス(クリエイティブなら開始日時も)で解決される Promise を返す。
  private selectStageScreen(): Promise<{ stageClass: StageClass; startEpoch?: TdbJulianDate }> {
    return selectStage(
      this.unlockManager,
      this.themePalette.current,
      () => { if (!this.shell.overlayManager.closeTopmostOnEscape()) this.devices.pauseMenu.toggle(); },
      () => this.devices.pauseMenu.toggle(false),
      () => this.devices.pauseMenu.openSettings(),
    );
  }

  // 現在の周回を畳む。何も動いていない状態で呼んでも安全。畳む直前にステージの
  // ラン終了時の締めを呼び、そこで記録された備蓄の出来事だけを、周回を始めた
  // スロットへ書き戻す。
  private endRun(): void {
    const run = this.run;
    if (run !== null) this.flushRunEnd(run);
    run?.dispose();
    this.run = null;
    this.runSlotId = null;
    this.resultScreen.close();
    this.devices.pauseMenu.toggle(false);
  }

  // 畳む周回のステージにラン終了時の締めをさせ、締めが記録した備蓄の出来事だけを
  // スロットへ書き戻す。締めの前後で recent の長さを比べ、締めが記録した出来事だけを
  // 切り出す — 前のフレームの出来事は followProgress が既に消費しているので、二重に
  // 書き戻さない。決着済みの周回では締めは冪等で何も記録しない。
  private flushRunEnd(run: Run): void {
    const slotId = this.runSlotId;
    if (slotId === null) return;
    const events = run.game.events;
    const before = events.recent.length;
    run.game.activeStage.onRunEnd();
    this.recordStockpileEvents(events.recent.slice(before), slotId);
  }

  // ページが閉じられるときの同期の書き戻し。beforeunload / pagehide から呼ぶ。endRun と
  // 同じ締めを共有し、ランを畳まずに締めの出来事だけを周回を始めたスロットへ書き戻す。
  // 書き戻しは同期の localStorage への書き込みだけで済む。決着済みのランでは締めは冪等で
  // 何も起きない。
  public flushBeforeUnload(): void {
    const run = this.run;
    if (run !== null) this.flushRunEnd(run);
  }

  // 勝敗を判定するステージだけが、遊んでいるセーブ枠の解放の記録を読む。判定しないステージは基底の天体から始める。
  private revealedBodiesFor(stageClass: StageClass): readonly string[] {
    const slot = this.slots.activeSlot();
    return stageClass.judgesOutcome && slot !== null ? slot.revealedBodies ?? BODY_REVEAL_BASE : BODY_REVEAL_BASE;
  }

  // 勝敗を判定するステージだけが、遊んでいるセーブ枠で発見済みの遺物を読む。
  private discoveredRelicsFor(stageClass: StageClass): readonly string[] {
    const slot = this.slots.activeSlot();
    return stageClass.judgesOutcome && slot !== null ? slot.discoveredRelics ?? [] : [];
  }

  // 現在の周回を畳んだ上で、再開する記録があればそこから、無ければ新しく Run を組み、起動をスロットへ記録する。
  // 新しく始めるランには、連敗の予告の選択もここで決める。
  private async startRun(
    stageClass: StageClass, snapshotId?: string, startEpoch?: TdbJulianDate,
  ): Promise<void> {
    this.endRun();
    this.blueprintShelf.reload();
    const initialSave = this.initialSaveFor(stageClass, snapshotId, startEpoch);
    const runOptions: RunOptions = {
      forecast: this.stageRecords.lossStreak(stageClass.id) >= FORECAST_LOSS_STREAK,
      revealedBodies: this.revealedBodiesFor(stageClass),
      discoveredRelics: this.discoveredRelicsFor(stageClass),
    };
    showLoading();
    // 備蓄はスロット単位の記録から始める。スナップショットの復元では巻き戻らない。
    const activeSlotId = this.slots.activeSlotId;
    try {
      const progress = new LoadingProgress(setLoadingProgress);
      const initialStockpiles = activeSlotId === null ? {} : this.slots.stockpiles(activeSlotId);
      this.run = initialSave === null
        ? await Run.create(
          stageClass, startEpoch ?? null, this.devices, this.viewOptions, this.themePalette,
          this.graphics, this.renderStyle, this.sections, this.syncSections,
          this.blueprintShelf, this.autoSave, progress, runOptions, layoutSmoke() === 'hudOnly',
          initialStockpiles,
        )
        : await Run.resume(
          initialSave, stageClass, this.devices, this.viewOptions, this.themePalette,
          this.graphics, this.renderStyle, this.sections, this.syncSections,
          this.blueprintShelf, this.autoSave, progress, layoutSmoke() === 'hudOnly',
          initialStockpiles,
        );
    } finally {
      hideLoading();
    }
    this.runSlotId = activeSlotId;
    const stage = this.run.game.activeStage;
    this.noteLaunched(stageClass);
    this.autoSave.beginRun(this.run.snapshot);
    // 決着済みのスナップショットから始まったランは決着の出来事を記録しないため、ここで締める。
    if (!stage.isPlaying) this.showResult(stage);
  }

  // このフレームの進行が記録した出来事を処理する。設計図の記録は棚へ写し、決着が記録されて
  // いればクリアを数えて結果画面を出す。Run.frame を回し終えたフレームごとに呼ぶ。
  public followProgress(): void {
    if (this.run === null) return;
    const { activeStage: stage, events } = this.run.game;
    this.recordBlueprintEvents(events.recent);
    this.recordStockpileEvents(events.recent, this.slots.activeSlotId);
    this.recordRelicEvents(events.recent);
    if (!events.recent.some(({ body }) => body.kind === 'stageDecided')) return;
    if (stage.phase === 'won') {
      this.unlockManager.reportClear(stage.id, this.devices.hud);
      // 勝利で解放された天体を、遊んでいるセーブ枠へ記録し、新たに解放されたものを知らせる。
      const slotId = this.slots.activeSlotId;
      if (slotId !== null) {
        const revealedBefore = new Set(this.slots.activeSlot()?.revealedBodies ?? BODY_REVEAL_BASE);
        this.slots.setRevealedBodies(slotId, stage.revealedBodies);
        for (const id of stage.revealedBodies) {
          if (revealedBefore.has(id)) continue;
          const name = this.run.game.celestialSystem.nameOf(id);
          this.devices.hud.toast(`<span style="color:var(--color-primary)">${name} が解放された</span>`);
        }
      }
    }
    const stats = stage.result?.stats ?? null;
    const comparison = stats === null ? null : this.noteOutcome(stage, stats);
    this.showResult(stage, comparison);
  }

  // 決着した成績を、ベストと比べてから記録する。比べた結果を返す。
  private noteOutcome(stage: Stage, stats: RunStats): BestComparison {
    const comparison = this.stageRecords.compare(stage.id, stats);
    this.stageRecords.record(stage.id, stage.phase, stats);
    return comparison;
  }

  // 直近の進行が発見した遺物を、遊んでいるセーブ枠へ記録する。発見は枠に残り、次のランから軌道標識として置かれる。
  private recordRelicEvents(events: readonly RunEvent[]): void {
    const slotId = this.slots.activeSlotId;
    if (slotId === null) return;
    for (const { body } of events) {
      if (body.kind !== 'relicDiscovered') continue;
      const known = this.slots.activeSlot()?.discoveredRelics ?? [];
      if (known.includes(body.id)) continue;
      this.slots.setDiscoveredRelics(slotId, [...known, body.id]);
    }
  }

  // 直近の進行が記録した設計図の記録を棚へ写す。記録できなかった操作があれば警告を出す。
  private recordBlueprintEvents(events: readonly RunEvent[]): void {
    const records = events.filter(
      ({ body }) => body.kind === 'blueprintRenamed' || body.kind === 'blueprintDeleted'
        || body.kind === 'salvageBlueprintGranted',
    );
    if (records.length === 0) return;
    // 棚の一覧がアクティブなセーブデータの切り替えに乗り遅れていると、別の一覧へ重ねて書き込む。
    this.blueprintShelf.reload();
    let failed = false;
    for (const { body } of records) {
      switch (body.kind) {
        case 'blueprintRenamed':
          if (!this.blueprintShelf.rename(body.id, body.name)) failed = true;
          break;
        case 'blueprintDeleted':
          if (!this.blueprintShelf.delete(body.id)) failed = true;
          break;
        case 'salvageBlueprintGranted': {
          const salvage = SALVAGE_BLUEPRINTS.find((entry) => entry.name === body.name);
          if (salvage === undefined || !this.blueprintShelf.add({
            id: salvage.id, name: salvage.name, createdAtReal: Date.now(), piece: salvage.piece,
          })) failed = true;
          break;
        }
        default:
          break;
      }
    }
    if (failed) this.devices.hud.hint('設計図を記録できませんでした', undefined, 'warn');
  }

  // 備蓄の出来事を、指定したセーブ枠の備蓄へ写す。預け入れは足し、修理・建造の支払いは引く。
  // 記録できなかった操作があれば警告を出す。
  private recordStockpileEvents(events: readonly RunEvent[], slotId: string | null): void {
    if (slotId === null) return;
    const stockpileEvents: StockpileEvent[] = [];
    for (const { body } of events) {
      if (body.kind !== 'materialStockpiled' && body.kind !== 'materialStockpileSpent') continue;
      stockpileEvents.push(body);
    }
    if (stockpileEvents.length === 0) return;
    const stockpiles = applyStockpileEvents(this.slots.stockpiles(slotId), stockpileEvents);
    if (!this.slots.writeStockpiles(slotId, stockpiles)) {
      this.devices.hud.hint('備蓄を記録できませんでした', undefined, 'warn');
    }
  }

  // 決着したランを締め、結果画面を出す。comparison は今回の決着をベストと比べた結果。読み直した
  // 決着では比べていないので null で、ベストの行は出さない。
  private showResult(stage: Stage, comparison: BestComparison | null = null): void {
    const activeSlotId = this.slots.activeSlotId;
    if (activeSlotId !== null) this.slots.noteRunEnded(activeSlotId);
    const result = stage.result ?? fallbackResult(stage.phase);
    const withBest = comparison !== null && result.stats !== null
      ? { ...result, detailHtml: result.detailHtml + bestDetailHtml(result.stats, comparison) }
      : result;
    this.resultScreen.show(withBest);
  }

  // 周回の初期セーブ。snapshotId があればそれを、無ければ終わっていない周回の再開(直近の周回と同じ
  // ステージ、かつ開始日時の指定なし)に限り自動セーブを復元する。直近の周回を読むので
  // noteLaunched より前に呼ぶ。復元できなければ undefined。
  private initialSaveFor(
    stageClass: StageClass, snapshotId?: string, startEpoch?: TdbJulianDate,
  ): SerializedGame | null {
    const activeSlotId = this.slots.activeSlotId;
    const lastRun = this.slots.activeSlot()?.lastRun ?? null;
    const resumesRunInProgress = startEpoch === undefined && activeSlotId !== null
      && lastRun !== null && !lastRun.ended && lastRun.stageId === stageClass.id;
    const initialSnapshotId = snapshotId
      ?? (resumesRunInProgress ? this.slots.autoSaveId(activeSlotId, stageClass.id) : null);
    return initialSnapshotId !== null
      ? this.snapshotService.load(initialSnapshotId, stageClass.id) ?? null
      : null;
  }

  // 実際に遊び始めたステージをスロットへ記録し、作り直しのために覚えておく。
  private noteLaunched(stageClass: StageClass): void {
    this.launchedStage = stageClass;
    const activeSlotId = this.slots.activeSlotId;
    if (activeSlotId !== null) this.slots.noteRunLaunched(activeSlotId, stageClass.id);
  }

  // 入力のコマンド commandId を受け、決着後の再出撃キーなら作り直す。
  public handleCommand(commandId: string): void {
    if (commandId === K.restart.code && this.run !== null && !this.run.game.activeStage.isPlaying) this.restart();
  }

  // 現在の起動ステージへ作り直す。まだ何も起動していなければ何もしない。
  public restart(): void {
    if (this.launchedStage === null) return;
    this.withTransition(() => this.startRun(this.launchedStage!));
  }

  // 選択画面を出し直し、選ばれたステージで作り直す。直近の周回を締めるので、この後に
  // 再読み込みしても選択画面から始まる。
  public returnToTitle(): void {
    this.withTransition(async () => {
      this.endRun();
      const activeSlotId = this.slots.activeSlotId;
      if (activeSlotId !== null) this.slots.noteRunEnded(activeSlotId);
      const { stageClass, startEpoch } = await this.selectStageScreen();
      return this.startRun(stageClass, undefined, startEpoch);
    });
  }

  // 現在の起動ステージを、指定したスナップショットの状態から作り直す。
  // まだ何も起動していなければ何もしない。
  public loadSnapshot(snapshotId: string): void {
    if (this.launchedStage === null) return;
    this.withTransition(() => this.startRun(this.launchedStage!, snapshotId));
  }

  // アクティブスロットが切り替わった後に呼ぶ。再開できる起動先があればそれで、
  // 無ければ選択画面で決めたステージで作り直す。
  public switchSlot(): void {
    this.withTransition(async () => {
      // 前のスロットの周回を畳んでから、次の起動先を決める。
      this.endRun();
      this.blueprintShelf.reload();
      const resumed = resumableStageClass(this.unlockManager, this.slots);
      const { stageClass, startEpoch } =
        resumed !== null ? { stageClass: resumed } : await this.selectStageScreen();
      return this.startRun(stageClass, undefined, startEpoch);
    });
  }

  // 周回の遷移の失敗を画面に出す。遷移が失敗すると current が null のまま進まなくなる。
  private fail(err: unknown): void {
    console.error(err);
    showFatalError(
      '次の周回の開始に失敗しました。',
      'ブラウザやGPUの状態を確認し、ページを再読み込みしてください。',
      err,
    );
  }
}
