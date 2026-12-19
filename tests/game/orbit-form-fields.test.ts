// sunSyncInclinationDeg の契約テスト。期待値の正本は J2 昇交点歳差の理論で、
// 高度 700 km の太陽同期傾斜角が約 98.2° であること、高度とともに単調に増えて
// 解の存在上限(約 5,973.7 km)で 180° に近づくこと、上限を超えると解が無く
// NaN になることを固定する。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { sunSyncInclinationDeg } from '../../src/game/creative/orbit-form-fields';

export function register(): void {
  test('orbit-form-fields: 高度 700 km の太陽同期傾斜角は約 98.2° の retrograde 解', () => {
    const incDeg = sunSyncInclinationDeg(700);
    assert.ok(Math.abs(incDeg - 98.2) < 0.05, `incDeg=${incDeg}`);
  });

  test('orbit-form-fields: 太陽同期傾斜角は高度とともに単調に増え、90° と 180° の間にある', () => {
    let previous = 90;
    for (const altKm of [0, 100, 400, 700, 1000, 2000, 4000, 5500]) {
      const incDeg = sunSyncInclinationDeg(altKm);
      assert.ok(incDeg > previous && incDeg < 180, `altKm=${altKm} → ${incDeg}`);
      previous = incDeg;
    }
  });

  test('orbit-form-fields: 解の存在上限近傍では傾斜角が 180° に近づく', () => {
    const incDeg = sunSyncInclinationDeg(5973.7);
    assert.ok(incDeg > 179 && incDeg < 180, `incDeg=${incDeg}`);
  });

  test('orbit-form-fields: 解の存在上限を超えた高度では NaN を返す', () => {
    for (const altKm of [5974, 6000, 10000, Infinity]) {
      assert.ok(Number.isNaN(sunSyncInclinationDeg(altKm)), `altKm=${altKm}`);
    }
  });

  test('orbit-form-fields: NaN の高度では NaN を返す', () => {
    assert.ok(Number.isNaN(sunSyncInclinationDeg(NaN)));
  });
}
