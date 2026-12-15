// record.ts の性質テスト。期待値の正本は「null でない非配列オブジェクトだけを通す」という
// isRecord の定義で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { isRecord } from '../../src/math/record';

export function register(): void {
  test('record: isRecord はプレーンなオブジェクトを通す', () => {
    assert.equal(isRecord({}), true);
    assert.equal(isRecord({ a: 1 }), true);
    assert.equal(isRecord(Object.create(null)), true);
    assert.equal(isRecord(new Date(0)), true);
  });

  test('record: isRecord は null・配列・関数・プリミティブを除く', () => {
    assert.equal(isRecord(null), false);
    assert.equal(isRecord(undefined), false);
    assert.equal(isRecord([]), false);
    assert.equal(isRecord([1, 2]), false);
    assert.equal(isRecord(() => 1), false);
    assert.equal(isRecord('object'), false);
    assert.equal(isRecord(42), false);
    assert.equal(isRecord(true), false);
    assert.equal(isRecord(Symbol('s')), false);
  });
}
