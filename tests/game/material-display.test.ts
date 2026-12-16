// 基地のプロパティウィンドウへ出す積載量・備蓄量の読み口の回帰テスト。
// ModularShip の実体は描画で document を要するため、getter を最小の this の形で直接呼ぶ。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { ModularShip } from '../../src/game/ship/modular-ship';
import { RunMaterialStockpiles, type MaterialStockpiles } from '../../src/game/material-stockpile';

interface CarriedThis { motion: { carriedMaterialKg: number } }
interface StockpileThis {
  assembly: { role: string };
  registry: { stockpiles?: MaterialStockpiles };
  id: string;
}

function carriedGet(): (this: CarriedThis) => number {
  const get = Object.getOwnPropertyDescriptor(ModularShip.prototype, 'carriedMaterialKg')?.get;
  assert.ok(get !== undefined);
  return get as (this: CarriedThis) => number;
}

function stockpileGet(): (this: StockpileThis) => number {
  const get = Object.getOwnPropertyDescriptor(ModularShip.prototype, 'stockpileAmount')?.get;
  assert.ok(get !== undefined);
  return get as (this: StockpileThis) => number;
}

export function register(): void {
  test('素材の表示: 積載量は運動の積載量を読む', () => {
    const get = carriedGet();
    assert.equal(get.call({ motion: { carriedMaterialKg: 12 } }), 12);
    assert.equal(get.call({ motion: { carriedMaterialKg: 0 } }), 0);
  });

  test('素材の表示: 備蓄量は基地のときだけ作業写しから読む', () => {
    const get = stockpileGet();
    const stockpiles = new RunMaterialStockpiles({ 'base-1': 34 });
    assert.equal(
      get.call({ assembly: { role: 'base' }, registry: { stockpiles }, id: 'base-1' }), 34,
    );
    assert.equal(
      get.call({ assembly: { role: 'base' }, registry: { stockpiles }, id: 'base-2' }), 0,
    );
    assert.equal(
      get.call({ assembly: { role: 'base' }, registry: {}, id: 'base-1' }), 0,
    );
    assert.equal(
      get.call({ assembly: { role: 'ship' }, registry: { stockpiles }, id: 'base-1' }), 0,
    );
  });

  test('素材の表示: 修理の進捗は connections の進捗を読む', () => {
    const progress = { missingHp: 42, cost: 12.6, seconds: 4.2, stalled: false };
    const method = ModularShip.prototype.repairProgress;
    assert.equal(
      method.call({ connections: { repairProgress: () => progress } } as unknown as ModularShip),
      progress,
    );
    assert.equal(
      method.call({ connections: { repairProgress: () => null } } as unknown as ModularShip),
      null,
    );
  });
}
