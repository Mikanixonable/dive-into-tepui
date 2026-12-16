// 備蓄のラン内作業写しと、スロット単位の永続化の回帰テスト。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { RunMaterialStockpiles, applyStockpileEvents, sanitizeStockpileRecord } from '../../src/game/material-stockpile';
import { parseStockpileList } from '../../src/launcher/save/save-store';
import { SaveSlots } from '../../src/launcher/save/save-slots';
import { checkSlotExportShape } from '../../src/launcher/save/save-transfer';
import { MemorySaveStore } from './memory-save-store';
import { serializedGame } from './serialized-game';
import type { SnapshotMeta } from '../../src/launcher/save/slot-data';

// 手動セーブ id の、一覧に出すための要約。
function meta(id: string): SnapshotMeta {
  return {
    id,
    pinned: false,
    name: id,
    createdAtReal: 0,
    simTime: 0,
    centerBodyId: 'earth',
    altitude: 0,
    speed: 0,
    hpRatio: 1,
    maxHp: 100,
    magazines: 0,
    playerCount: 1,
    enemyAliveCount: 0,
    phase: 'playing',
  };
}

export function register(): void {
  test('material stockpile: 記録の無い拠点は 0、預けたぶんだけ増える', () => {
    const stockpiles = new RunMaterialStockpiles({ 'base-1': 12 });
    assert.equal(stockpiles.amountOf('base-1'), 12);
    assert.equal(stockpiles.amountOf('base-2'), 0);
    stockpiles.deposit('base-1', 8);
    stockpiles.deposit('base-2', 5);
    assert.equal(stockpiles.amountOf('base-1'), 20);
    assert.equal(stockpiles.amountOf('base-2'), 5);
  });

  test('material stockpile: 有限の正の数でない預け入れは無視する', () => {
    const stockpiles = new RunMaterialStockpiles({ 'base-1': 12 });
    stockpiles.deposit('base-1', 0);
    stockpiles.deposit('base-1', -5);
    stockpiles.deposit('base-1', Number.NaN);
    stockpiles.deposit('base-2', -1);
    assert.equal(stockpiles.amountOf('base-1'), 12);
    assert.equal(stockpiles.amountOf('base-2'), 0);
  });

  test('material stockpile: 初期記録の壊れた項目は外す', () => {
    const stockpiles = new RunMaterialStockpiles({ 'base-1': 12, 'base-2': -3, 'base-3': 0 });
    assert.equal(stockpiles.amountOf('base-1'), 12);
    assert.equal(stockpiles.amountOf('base-2'), 0);
    assert.equal(stockpiles.amountOf('base-3'), 0);
  });

  test('material stockpile: 記録の検証は有限な非負数だけを通す', () => {
    assert.deepEqual(
      sanitizeStockpileRecord({ 'base-1': 12, 'base-2': 'x', 'base-3': -5, 'base-4': Number.NaN }),
      { 'base-1': 12 },
    );
    assert.deepEqual(sanitizeStockpileRecord(null), {});
    assert.deepEqual(sanitizeStockpileRecord([]), {});
    assert.deepEqual(sanitizeStockpileRecord('備蓄でない値'), {});
  });

  test('material stockpile: 支出の出来事はスロットの備蓄から引く', () => {
    assert.deepEqual(
      applyStockpileEvents(
        { 'base-1': 100 },
        [{ kind: 'materialStockpileSpent', baseId: 'base-1', amount: 30 }],
      ),
      { 'base-1': 70 },
    );
  });

  test('material stockpile: 支出が残高を超えると 0 で止まり記録が消える', () => {
    assert.deepEqual(
      applyStockpileEvents(
        { 'base-1': 40 },
        [{ kind: 'materialStockpileSpent', baseId: 'base-1', amount: 100 }],
      ),
      {},
    );
    assert.deepEqual(
      applyStockpileEvents(
        {},
        [{ kind: 'materialStockpileSpent', baseId: 'base-1', amount: 10 }],
      ),
      {},
    );
  });

  test('material stockpile: 預け入れと支出を同じ出来事の列で写せる', () => {
    const record = applyStockpileEvents(
      { 'base-1': 50, 'base-2': 20 },
      [
        { kind: 'materialStockpiled', baseId: 'base-1', amount: 10 },
        { kind: 'materialStockpileSpent', baseId: 'base-2', amount: 20 },
        { kind: 'materialStockpileSpent', baseId: 'base-1', amount: 0 },
      ],
    );
    assert.deepEqual(record, { 'base-1': 60 });
  });

  test('material stockpile: 本体の読み戻しは版違いと破損を空として扱う', () => {
    assert.deepEqual(parseStockpileList(null), {});
    assert.deepEqual(parseStockpileList('壊れたJSON'), {});
    assert.deepEqual(parseStockpileList(JSON.stringify({ version: 2, stockpiles: { 'base-1': 12 } })), {});
    assert.deepEqual(
      parseStockpileList(JSON.stringify({
        version: 1, stockpiles: { 'base-1': 12, 'base-2': 'x', 'base-3': -5 },
      })),
      { 'base-1': 12 },
    );
  });

  test('material stockpile: 備蓄はスロットごとに持ち、別スロットからは見えない', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const first = slots.activeSlotId;
    assert.ok(first !== null);
    const second = slots.createSlot('別のセーブデータ');
    assert.equal(slots.writeStockpiles(first, { 'base-1': 12 }), true);

    assert.deepEqual(slots.stockpiles(first), { 'base-1': 12 });
    assert.deepEqual(slots.stockpiles(second.id), {});
    assert.equal(slots.writeStockpiles('無いスロット', { 'base-1': 1 }), false);
  });

  test('material stockpile: 複製と書き出し→取り込みで備蓄を持っていく', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const slotId = slots.activeSlotId;
    assert.ok(slotId !== null);
    assert.equal(slots.addManualSave(slotId, 'stage00', meta('snap-1'), serializedGame('stage00')), true);
    assert.equal(slots.writeStockpiles(slotId, { 'base-1': 12, 'base-2': 5 }), true);

    const copy = slots.duplicateSlot(slotId);
    assert.ok(copy !== null);
    assert.deepEqual(slots.stockpiles(copy.id), { 'base-1': 12, 'base-2': 5 });

    const exported = slots.exportSlot(slotId);
    assert.ok(exported !== null);
    assert.deepEqual(exported.stockpiles, { 'base-1': 12, 'base-2': 5 });
    const checked = checkSlotExportShape(exported);
    if (!checked.ok) assert.fail(checked.reason);
    const imported = slots.importSlot(checked.exp);
    assert.ok(imported !== null);
    assert.deepEqual(slots.stockpiles(imported.id), { 'base-1': 12, 'base-2': 5 });
  });

  test('material stockpile: 書き出し→取り込みで壊れた備蓄だけ除外される', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const slotId = slots.activeSlotId;
    assert.ok(slotId !== null);
    assert.equal(slots.addManualSave(slotId, 'stage00', meta('snap-1'), serializedGame('stage00')), true);
    assert.equal(slots.writeStockpiles(slotId, { 'base-1': 12 }), true);

    const exported = slots.exportSlot(slotId);
    assert.ok(exported !== null);
    const checked = checkSlotExportShape({
      ...exported,
      stockpiles: { 'base-1': 12, 'base-2': '壊れた値', 'base-3': -5 },
    });
    if (!checked.ok) assert.fail(checked.reason);
    assert.deepEqual(checked.exp.stockpiles, { 'base-1': 12 });

    const imported = slots.importSlot(checked.exp);
    assert.ok(imported !== null);
    assert.deepEqual(slots.stockpiles(imported.id), { 'base-1': 12 });
  });

  test('material stockpile: 備蓄はスロットの削除で消える', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const first = slots.activeSlotId;
    assert.ok(first !== null);
    const second = slots.createSlot('別のセーブデータ');
    assert.equal(slots.writeStockpiles(first, { 'base-1': 12 }), true);

    slots.deleteSlot(first);
    assert.deepEqual(store.readStockpiles(first), {});
    assert.deepEqual(slots.stockpiles(second.id), {});
  });

  test('material stockpile: 壊れた本体は空として読み、書き直しで直る', () => {
    const store = new MemorySaveStore();
    const slots = SaveSlots.load(store);
    const slotId = slots.activeSlotId;
    assert.ok(slotId !== null);
    store.writeRawStockpiles(slotId, { version: 1, stockpiles: { 'base-1': 12, 'base-2': 'x' } });
    assert.deepEqual(slots.stockpiles(slotId), { 'base-1': 12 });
    assert.equal(slots.writeStockpiles(slotId, { 'base-1': 30 }), true);
    assert.deepEqual(slots.stockpiles(slotId), { 'base-1': 30 });
  });
}
