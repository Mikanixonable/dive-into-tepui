// sample-distribution.ts の性質テスト。期待値の正本は「最近傍順位法で百分位値を取る」
// という percentile の定義と、distributionOf の要約の定義で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { distributionOf, percentile } from '../../src/math/sample-distribution';

export function register(): void {
  test('sample-distribution: percentile は空の標本で 0 を返す', () => {
    assert.equal(percentile([], 0.5), 0);
    assert.equal(percentile([], 0.95), 0);
  });

  test('sample-distribution: percentile は最近傍順位法で値を取る', () => {
    const sorted = [10, 20, 30, 40];
    assert.equal(percentile(sorted, 0), 10);
    assert.equal(percentile(sorted, 0.25), 10);
    assert.equal(percentile(sorted, 0.5), 20);
    assert.equal(percentile(sorted, 0.95), 40);
    assert.equal(percentile(sorted, 1), 40);
  });

  test('sample-distribution: percentile は単一要素なら割合によらずその値を返す', () => {
    assert.equal(percentile([7], 0), 7);
    assert.equal(percentile([7], 0.5), 7);
    assert.equal(percentile([7], 1), 7);
  });

  test('sample-distribution: distributionOf は空の標本で全部 0 を返す', () => {
    assert.deepEqual(distributionOf([]), { avg: 0, p50: 0, p95: 0, max: 0 });
  });

  test('sample-distribution: distributionOf は未整列の標本を平均・p50・p95・最大へまとめる', () => {
    const values = [40, 10, 30, 20];
    assert.deepEqual(distributionOf(values), { avg: 25, p50: 20, p95: 40, max: 40 });
    // 入力の並びは変えない。
    assert.deepEqual(values, [40, 10, 30, 20]);
  });
}
