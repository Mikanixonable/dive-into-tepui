// ランチャーのラン終了時の締めの回帰テスト。畳む直前にステージの締めが記録した備蓄の
// 出来事だけを、周回を始めたスロットへ書き戻すことを試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { Launcher } from '../../src/launcher/launcher';
import { RunEventLog } from '../../src/game/run-events';
import { MOON_DEPOT_BASE_ID } from '../../src/game/lunar-mining';
import { SaveSlots } from '../../src/launcher/save/save-slots';
import { MemorySaveStore } from './memory-save-store';
import type { Run } from '../../src/run/run';

// 締めで備蓄の出来事を記録するステージの代役。本物のステージと同じく game.events へ
// 記録する。1回目だけ記録し、2回目以降は何も記録しない(決着済みの締めの冪等性を模す)。
class FlushingStage {
  public calls = 0;
  public constructor(private readonly log: RunEventLog) {}
  public onRunEnd(): void {
    this.calls++;
    if (this.calls > 1) return;
    this.log.record({
      kind: 'materialStockpileSpent', baseId: 'merged-ship', baseName: '戦闘船', amount: 100,
    });
    this.log.record({
      kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: '月補給拠点', amount: 100,
    });
  }
}

// 何も記録しないステージの代役。接舷していないランを模す。
class QuietStage {
  public calls = 0;
  public onRunEnd(): void { this.calls++; }
}

// Launcher はコンストラクタで結果画面と設計図の棚を組むので、node では endRun が読む
// 欄だけを差し込んだ骨組みを作り、ラン終了時の締めを試す。
interface BareLauncherFields {
  run: Run | null;
  runSlotId: string | null;
  slots: SaveSlots;
  resultScreen: { close(): void };
  devices: { pauseMenu: { toggle(open?: boolean): void } };
}

function bareLauncher(slots: SaveSlots): Launcher {
  const launcher = Object.create(Launcher.prototype) as Launcher;
  const fields = launcher as unknown as BareLauncherFields;
  fields.run = null;
  fields.runSlotId = null;
  fields.slots = slots;
  fields.resultScreen = { close(): void {} };
  fields.devices = { pauseMenu: { toggle(): void {} } };
  return launcher;
}

// 骨組みの endRun を呼ぶ(private のため型で開ける)。
function endRunOf(launcher: Launcher): void {
  (launcher as unknown as { endRun(): void }).endRun();
}

// 骨組みへ畳む周回を差し込む。disposed は dispose が呼ばれたかの印。
function attachRun(
  launcher: Launcher, log: RunEventLog, stage: { onRunEnd(): void }, slotId: string,
): { disposed: boolean } {
  const state = { disposed: false };
  const fields = launcher as unknown as BareLauncherFields;
  fields.run = {
    game: { events: log, activeStage: stage },
    dispose(): void { state.disposed = true; },
  } as unknown as Run;
  fields.runSlotId = slotId;
  return state;
}

export function register(): void {
  test('ランチャーのラン終了: 締めが記録した備蓄の出来事だけを周回開始時のスロットへ書き戻す', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const runSlotId = slots.activeSlotId;
    assert.ok(runSlotId !== null);
    const nextSlot = slots.createSlot('別のセーブデータ');
    // 接舷で合体船の id の下へ寄せた備蓄 100 と、拠点の既存の備蓄 50。
    assert.equal(slots.writeStockpiles(runSlotId, { 'merged-ship': 100, [MOON_DEPOT_BASE_ID]: 50 }), true);
    const launcher = bareLauncher(slots);
    const log = new RunEventLog();
    // 前のフレームの出来事は followProgress が既に消費してスロットへ反映済み。
    // ここでは拠点への預け入れ 10 が既に 50 へ含まれている。
    log.record({
      kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: '月補給拠点', amount: 10,
    });
    const stage = new FlushingStage(log);
    const run = attachRun(launcher, log, stage, runSlotId);
    // スロット切替の順序: 新しいスロットがアクティブになってから endRun が走る。
    slots.setActiveSlot(nextSlot.id);

    endRunOf(launcher);

    assert.equal(stage.calls, 1);
    assert.equal(run.disposed, true);
    // 締めの支出で合体船の id の項目が消え、拠点へ 100 が足される。消費済みの
    // 預け入れ 10 を二重に足していたら 160 になる。
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 150 });
    assert.deepEqual(slots.stockpiles(nextSlot.id), {});
  });

  test('ランチャーのラン終了: 締めが何も記録しなければスロットは変わらず、二度目の畳みは無変化', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const runSlotId = slots.activeSlotId;
    assert.ok(runSlotId !== null);
    assert.equal(slots.writeStockpiles(runSlotId, { [MOON_DEPOT_BASE_ID]: 50 }), true);
    const launcher = bareLauncher(slots);
    const log = new RunEventLog();
    const stage = new QuietStage();
    const run = attachRun(launcher, log, stage, runSlotId);

    endRunOf(launcher);

    assert.equal(stage.calls, 1);
    assert.equal(run.disposed, true);
    assert.equal(log.recent.length, 0);
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 50 });

    endRunOf(launcher);
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 50 });
  });

  test('ランチャーのラン終了: 周回が無ければ何もしない', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const launcher = bareLauncher(slots);

    endRunOf(launcher);

    assert.equal((launcher as unknown as BareLauncherFields).run, null);
  });

  test('ランチャーのページを閉じる: beforeunload の書き戻しは締めの出来事だけを周回開始時のスロットへ書き戻し、その後の畳みは二重に書き戻さない', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const runSlotId = slots.activeSlotId;
    assert.ok(runSlotId !== null);
    const nextSlot = slots.createSlot('別のセーブデータ');
    // 接舷で合体船の id の下へ寄せた備蓄 100 と、拠点の既存の備蓄 50。
    assert.equal(slots.writeStockpiles(runSlotId, { 'merged-ship': 100, [MOON_DEPOT_BASE_ID]: 50 }), true);
    const launcher = bareLauncher(slots);
    const log = new RunEventLog();
    // 前のフレームの出来事は followProgress が既に消費してスロットへ反映済み。
    // ここでは拠点への預け入れ 10 が既に 50 へ含まれている。
    log.record({
      kind: 'materialStockpiled', baseId: MOON_DEPOT_BASE_ID, baseName: '月補給拠点', amount: 10,
    });
    const stage = new FlushingStage(log);
    const run = attachRun(launcher, log, stage, runSlotId);
    // ページが閉じる直前にスロットが切り替わっていても、書き戻し先は周回を始めたスロット。
    slots.setActiveSlot(nextSlot.id);

    launcher.flushBeforeUnload();

    assert.equal(stage.calls, 1);
    // ページが死ぬのでランは畳まない。生き延びて endRun が走っても締めは冪等。
    assert.equal(run.disposed, false);
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 150 });
    assert.deepEqual(slots.stockpiles(nextSlot.id), {});

    endRunOf(launcher);

    assert.equal(stage.calls, 2);
    assert.equal(run.disposed, true);
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 150 });
    assert.deepEqual(slots.stockpiles(nextSlot.id), {});
  });

  test('ランチャーのページを閉じる: 二度の書き戻しは二重に書き戻さない', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const runSlotId = slots.activeSlotId;
    assert.ok(runSlotId !== null);
    assert.equal(slots.writeStockpiles(runSlotId, { 'merged-ship': 100, [MOON_DEPOT_BASE_ID]: 50 }), true);
    const launcher = bareLauncher(slots);
    const log = new RunEventLog();
    const stage = new FlushingStage(log);
    attachRun(launcher, log, stage, runSlotId);

    launcher.flushBeforeUnload();
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 150 });

    // beforeunload と pagehide が両方発火したときの二度目。締めはもう何も記録しない。
    launcher.flushBeforeUnload();

    assert.equal(stage.calls, 2);
    assert.deepEqual(slots.stockpiles(runSlotId), { [MOON_DEPOT_BASE_ID]: 150 });
  });

  test('ランチャーのページを閉じる: 周回が無ければ何もしない', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const launcher = bareLauncher(slots);

    launcher.flushBeforeUnload();

    assert.equal((launcher as unknown as BareLauncherFields).run, null);
  });
}
