// error-message.ts の性質テスト。期待値の正本は「Error は message、それ以外は
// String 化 / 代替文言」という定義で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { errorMessageOf, errorMessageOr } from '../../src/math/error-message';

export function register(): void {
  test('error-message: errorMessageOf は Error の message をそのまま返す', () => {
    assert.equal(errorMessageOf(new Error('failed')), 'failed');
    assert.equal(errorMessageOf(new TypeError('failed to fetch')), 'failed to fetch');
    assert.equal(errorMessageOf(new Error('')), '');
  });

  test('error-message: errorMessageOf は非エラー値を String 化する', () => {
    assert.equal(errorMessageOf('failed'), 'failed');
    assert.equal(errorMessageOf(500), '500');
    assert.equal(errorMessageOf(null), 'null');
    assert.equal(errorMessageOf(undefined), 'undefined');
  });

  test('error-message: errorMessageOr は Error の message を代替文言より優先する', () => {
    assert.equal(errorMessageOr(new Error('failed'), 'fallback'), 'failed');
    assert.equal(errorMessageOr(new Error(''), 'fallback'), '');
  });

  test('error-message: errorMessageOr は非エラー値に代替文言を返す', () => {
    assert.equal(errorMessageOr('failed', 'fallback'), 'fallback');
    assert.equal(errorMessageOr(500, 'fallback'), 'fallback');
    assert.equal(errorMessageOr(null, 'fallback'), 'fallback');
    assert.equal(errorMessageOr(undefined, 'fallback'), 'fallback');
    assert.equal(errorMessageOr({ message: 'failed' }, 'fallback'), 'fallback');
  });
}
