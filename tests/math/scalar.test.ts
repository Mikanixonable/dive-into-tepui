// scalar.ts の性質テスト。期待値の正本は「区間内はそのまま、区間外は近い側の端点へ寄る」
// という丸め込みの定義と、有限でない入力に対する各関数の契約で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { clamp, clamp01, clampFinite, lerp, positiveModulo, smoothstep } from '../../src/math/scalar';

export function register(): void {
  test('scalar: clamp は区間内をそのまま、区間外を端点へ丸め込む', () => {
    assert.equal(clamp(0.5, 0, 1), 0.5);
    assert.equal(clamp(-1, 0, 1), 0);
    assert.equal(clamp(2, 0, 1), 1);
    assert.equal(clamp(-5, -3, 3), -3);
    assert.equal(clamp(Infinity, 0, 1), 1);
    assert.equal(clamp(-Infinity, 0, 1), 0);
    assert.ok(Number.isNaN(clamp(NaN, 0, 1)));
  });

  test('scalar: clampFinite は有限でない入力を下限へ倒す', () => {
    assert.equal(clampFinite(0.5, 0, 1), 0.5);
    assert.equal(clampFinite(-1, 0, 1), 0);
    assert.equal(clampFinite(2, 0, 1), 1);
    assert.equal(clampFinite(NaN, 0, 1), 0);
    assert.equal(clampFinite(Infinity, 2.5, 6.5), 2.5);
    assert.equal(clampFinite(-Infinity, 2.5, 6.5), 2.5);
  });

  test('scalar: clamp01 は [0, 1] へ丸め込む', () => {
    assert.equal(clamp01(0.25), 0.25);
    assert.equal(clamp01(-0.5), 0);
    assert.equal(clamp01(1.5), 1);
    assert.ok(Number.isNaN(clamp01(NaN)));
  });

  test('scalar: positiveModulo は剰余を [0, divisor) へ畳む', () => {
    assert.equal(positiveModulo(370, 360), 10);
    assert.equal(positiveModulo(-10, 360), 350);
    assert.equal(positiveModulo(360, 360), 0);
    assert.equal(positiveModulo(-360, 360), 0);
    assert.equal(positiveModulo(-0.25, 1), 0.75);
    assert.equal(positiveModulo(-1, 4), 3);
    assert.ok(Number.isNaN(positiveModulo(NaN, 360)));
    assert.ok(Number.isNaN(positiveModulo(Infinity, 360)));
    assert.ok(Number.isNaN(positiveModulo(1, 0)));
  });

  test('scalar: lerp は両端と中点を返し、範囲外は外挿する', () => {
    assert.equal(lerp(2, 6, 0), 2);
    assert.equal(lerp(2, 6, 1), 6);
    assert.equal(lerp(2, 6, 0.25), 3);
    assert.equal(lerp(2, 6, 2), 10);
    assert.equal(lerp(2, 6, -0.5), 0);
    assert.ok(Number.isNaN(lerp(2, 6, NaN)));
    assert.ok(Number.isNaN(lerp(NaN, 6, 0.5)));
  });

  test('scalar: smoothstep は両端で 0/1、区間外は端点へ丸め込み、中点で 0.5', () => {
    assert.equal(smoothstep(0, 1, 0), 0);
    assert.equal(smoothstep(0, 1, 1), 1);
    assert.equal(smoothstep(0, 1, 0.5), 0.5);
    assert.equal(smoothstep(0, 1, -1), 0);
    assert.equal(smoothstep(0, 1, 2), 1);
    assert.equal(smoothstep(2, 6, 4), 0.5);
    assert.equal(smoothstep(1, 0, 0.5), 0.5);
    assert.equal(smoothstep(1, 0, 1), 0);
    assert.equal(smoothstep(1, 0, 0), 1);
    assert.ok(Number.isNaN(smoothstep(0, 1, NaN)));
  });
}
