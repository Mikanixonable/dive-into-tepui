// earth-surface/errors.ts の性質テスト。期待値の正本は「中断を表す AbortError
// かどうか」という isAbort の定義で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { EarthSurfaceHttpError, errorMessageOf, isAbort } from '../../src/render/earth-surface/errors';

export function register(): void {
  test('earth-surface-errors: isAbort は AbortError の DOMException だけを真とする', () => {
    assert.equal(isAbort(new DOMException('aborted', 'AbortError')), true);
    assert.equal(isAbort(new DOMException('invalid', 'InvalidStateError')), false);
  });

  test('earth-surface-errors: isAbort は名前が同じでも DOMException でなければ偽とする', () => {
    const error = new Error('aborted');
    error.name = 'AbortError';
    assert.equal(isAbort(error), false);
    assert.equal(isAbort({ name: 'AbortError' }), false);
  });

  test('earth-surface-errors: isAbort は通常の失敗と非エラー値を偽とする', () => {
    assert.equal(isAbort(new EarthSurfaceHttpError(500)), false);
    assert.equal(isAbort(new TypeError('failed to fetch')), false);
    assert.equal(isAbort(null), false);
    assert.equal(isAbort(undefined), false);
    assert.equal(isAbort('AbortError'), false);
  });

  test('earth-surface-errors: errorMessageOf は Error の message をそのまま返す', () => {
    assert.equal(errorMessageOf(new Error('failed')), 'failed');
    assert.equal(errorMessageOf(new EarthSurfaceHttpError(500)), 'Earth surface HTTP 500');
    assert.equal(errorMessageOf(new Error('')), '');
  });

  test('earth-surface-errors: errorMessageOf は非エラー値を String 化する', () => {
    assert.equal(errorMessageOf('failed'), 'failed');
    assert.equal(errorMessageOf(500), '500');
    assert.equal(errorMessageOf(null), 'null');
    assert.equal(errorMessageOf(undefined), 'undefined');
  });
}
