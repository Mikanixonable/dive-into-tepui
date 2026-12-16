// 月面採掘の加算計算の回帰テスト。速度・端数の持ち越し・出来事のまとめを試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import {
  LUNAR_MINING_EVENT_KG, LUNAR_MINING_RATE_KG_PER_HOUR, LunarMining,
} from '../../src/game/lunar-mining';

export function register(): void {
  test('月面採掘の速度: 10 素材/h', () => {
    assert.equal(LUNAR_MINING_RATE_KG_PER_HOUR, 10);
  });

  test('月面採掘の加算: 初回は基準だけを定めて 0 を返す', () => {
    const mining = new LunarMining();
    assert.equal(mining.advanceTo(0), 0);
    assert.equal(mining.advanceTo(0), 0);
  });

  test('月面採掘の加算: 1 シミュレーション時間で 10 kg 掘れる', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    assert.equal(mining.advanceTo(3600), 10);
  });

  test('月面採掘の加算: 速度パラメーターどおりに増える', () => {
    const mining = new LunarMining();
    mining.advanceTo(1000);
    assert.equal(mining.advanceTo(1000 + 7200), 20);
    assert.equal(mining.advanceTo(1000 + 7200 + 36000), 100);
  });

  test('月面採掘の加算: 1 kg 未満の端数は次へ持ち越す', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    // 180 秒は 0.5 kg なのでまだ 0。次の 180 秒で 1 kg になって出る。
    assert.equal(mining.advanceTo(180), 0);
    assert.equal(mining.advanceTo(360), 1);
    assert.equal(mining.advanceTo(360 + 1800), 5);
  });

  test('月面採掘の加算: 時刻が進まなければ掘れない', () => {
    const mining = new LunarMining();
    mining.advanceTo(3600);
    assert.equal(mining.advanceTo(3600), 0);
    assert.equal(mining.advanceTo(3600), 0);
  });

  test('月面採掘の加算: 時刻が戻っても掘れない', () => {
    const mining = new LunarMining();
    mining.advanceTo(7200);
    assert.equal(mining.advanceTo(3600), 0);
    // 基準は最後に見た時刻へ付いていくので、戻った時刻から前に進めばそのぶん掘れる。
    assert.equal(mining.advanceTo(7200), 10);
  });

  test('月面採掘の加算: 掘った量は 0 未満にならない', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    assert.ok(mining.advanceTo(3600) >= 0);
    assert.ok(mining.advanceTo(-3600) >= 0);
  });

  test('月面採掘の出来事: 10 kg に満たなければ記録しない', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    mining.advanceTo(1800);
    assert.equal(mining.takeRecordKg(), 0);
  });

  test('月面採掘の出来事: 10 kg ごとにまとめて記録し、取り出したら 0 に戻る', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    assert.equal(mining.advanceTo(3600), 10);
    assert.equal(mining.takeRecordKg(), 10);
    assert.equal(mining.takeRecordKg(), 0);
    assert.equal(mining.advanceTo(7200), 10);
    assert.equal(mining.takeRecordKg(), 10);
  });

  test('月面採掘の出来事: まとめる量は 10 kg', () => {
    assert.equal(LUNAR_MINING_EVENT_KG, 10);
  });

  test('月面採掘のフラッシュ: 10 kg に満たない未記録の残量を取り出す', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    mining.advanceTo(1800);
    assert.equal(mining.takeUnrecordedKg(), 5);
    assert.equal(mining.takeUnrecordedKg(), 0);
  });

  test('月面採掘のフラッシュ: 記録済みのぶんは取り出さない', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    assert.equal(mining.advanceTo(3600), 10);
    assert.equal(mining.takeRecordKg(), 10);
    assert.equal(mining.takeUnrecordedKg(), 0);
  });

  test('月面採掘のフラッシュ: 未記録のぶんが無ければ 0 を返す', () => {
    const mining = new LunarMining();
    assert.equal(mining.takeUnrecordedKg(), 0);
  });

  test('月面採掘のフラッシュ: 1 kg 未満の端数は取り出さない', () => {
    const mining = new LunarMining();
    mining.advanceTo(0);
    mining.advanceTo(180);
    assert.equal(mining.takeUnrecordedKg(), 0);
    // 端数は持ち越され、次の 180 秒で 1 kg になって取り出せる。
    mining.advanceTo(360);
    assert.equal(mining.takeUnrecordedKg(), 1);
  });
}
