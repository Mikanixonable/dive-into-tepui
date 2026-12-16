// 備蓄の引き出しの回帰テスト。修理・建造の支払いで残高を減らす口。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { RunMaterialStockpiles } from '../../src/game/material-stockpile';

export function register(): void {
  test('備蓄の引き出し: 残高の範囲で引き出せる', () => {
    const stockpiles = new RunMaterialStockpiles({ base: 100 });
    assert.equal(stockpiles.withdraw('base', 30), 30);
    assert.equal(stockpiles.amountOf('base'), 70);
  });

  test('備蓄の引き出し: 残高を超える引き出しは残高でクランプする', () => {
    const stockpiles = new RunMaterialStockpiles({ base: 40 });
    assert.equal(stockpiles.withdraw('base', 100), 40);
    assert.equal(stockpiles.amountOf('base'), 0);
  });

  test('備蓄の引き出し: 記録の無い拠点からは 0 しか引き出せない', () => {
    const stockpiles = new RunMaterialStockpiles();
    assert.equal(stockpiles.withdraw('base', 10), 0);
    assert.equal(stockpiles.amountOf('base'), 0);
  });

  test('備蓄の引き出し: 0 以下の引き出しは何もしない', () => {
    const stockpiles = new RunMaterialStockpiles({ base: 50 });
    assert.equal(stockpiles.withdraw('base', 0), 0);
    assert.equal(stockpiles.withdraw('base', -5), 0);
    assert.equal(stockpiles.amountOf('base'), 50);
  });

  test('備蓄の引き出し: 残高をちょうど引き出すと記録が消える', () => {
    const stockpiles = new RunMaterialStockpiles({ base: 25 });
    assert.equal(stockpiles.withdraw('base', 25), 25);
    assert.equal(stockpiles.amountOf('base'), 0);
    assert.equal(stockpiles.withdraw('base', 1), 0);
  });
}
