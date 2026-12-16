// angle.ts の性質テスト。期待値の正本は「位相を 2π の整数倍だけずらしても向きは変わらず、
// 畳んだ値は [0, 2π) に収まる」という数学的な性質で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { DEG_TO_RAD, RAD_TO_DEG, acosClamped, asinClamped, wrapAngle, wrapAnglePi } from '../../src/math/angle';

const TAU = 2 * Math.PI;

export function register(): void {
  test('angle: 度とラジアンの換算係数は互いに逆数で、180° = π rad', () => {
    assert.equal(180 * DEG_TO_RAD, Math.PI);
    assert.equal(Math.PI * RAD_TO_DEG, 180);
    assert.equal(DEG_TO_RAD * RAD_TO_DEG, 1);
  });

  test('angle: 畳んだ位相は [0, 2π) に収まる', () => {
    for (const angle of [-100, -7.5, -TAU, -1e-9, 0, 1e-9, Math.PI, TAU - 1e-9, TAU, 123.4]) {
      const wrapped = wrapAngle(angle);
      assert.ok(wrapped >= 0 && wrapped < TAU, `angle=${angle} → ${wrapped}`);
    }
  });

  test('angle: 畳み込みは向きを変えない(2π の整数倍だけずれる)', () => {
    for (const angle of [0.1, -3.7, 42.0, -Math.PI]) {
      assert.ok(
        Math.abs(Math.sin(angle) - Math.sin(wrapAngle(angle))) < 1e-12
        && Math.abs(Math.cos(angle) - Math.cos(wrapAngle(angle))) < 1e-12,
        `angle=${angle}`,
      );
    }
  });

  test('angle: 区間内の位相はそのまま返る', () => {
    for (const angle of [0, 1e-9, Math.PI / 3, Math.PI, TAU - 1e-9]) {
      assert.ok(Math.abs(wrapAngle(angle) - angle) < 1e-12, `angle=${angle}`);
    }
  });

  test('angle: 大きな位相・負の位相も [0, 2π) へ畳まれ向きを保つ', () => {
    // 18,000 年規模の元期オフセットで積み上がる 1e5 rad 級を想定する。
    // 入力自体の ulp が 1e-11 rad 級なので、向きの一致はその桁で見る。
    for (const angle of [1e5, -1e5, 123456.789, -98765.4321]) {
      const wrapped = wrapAngle(angle);
      assert.ok(wrapped >= 0 && wrapped < TAU, `angle=${angle} → ${wrapped}`);
      assert.ok(
        Math.abs(Math.sin(angle) - Math.sin(wrapped)) < 1e-9
        && Math.abs(Math.cos(angle) - Math.cos(wrapped)) < 1e-9,
        `angle=${angle}`,
      );
    }
  });

  test('angle: wrapAnglePi は [-π, π) へ畳む(境界 ±π・±3π は -π)', () => {
    assert.equal(wrapAnglePi(Math.PI), -Math.PI);
    assert.equal(wrapAnglePi(-Math.PI), -Math.PI);
    assert.equal(wrapAnglePi(3 * Math.PI), -Math.PI);
    assert.equal(wrapAnglePi(-3 * Math.PI), -Math.PI);
    assert.equal(wrapAnglePi(0), 0);
    assert.equal(wrapAnglePi(TAU), 0);
    assert.equal(wrapAnglePi(-TAU), 0);
    for (const angle of [-100, -7.5, -Math.PI / 2, Math.PI / 2, Math.PI - 1e-9, 123.4]) {
      const wrapped = wrapAnglePi(angle);
      assert.ok(wrapped >= -Math.PI && wrapped < Math.PI, `angle=${angle} → ${wrapped}`);
      assert.ok(
        Math.abs(Math.sin(angle) - Math.sin(wrapped)) < 1e-12
        && Math.abs(Math.cos(angle) - Math.cos(wrapped)) < 1e-12,
        `angle=${angle}`,
      );
    }
  });

  test('angle: wrapAnglePi は区間内の角度をそのまま返す', () => {
    for (const angle of [-Math.PI, -1.5, 0, 1.5, Math.PI - 1e-9]) {
      assert.ok(Math.abs(wrapAnglePi(angle) - angle) < 1e-12, `angle=${angle}`);
    }
  });
  test('angle: acosClamped は定義域外を端点へ寄せ、NaN は伝播する', () => {
    assert.equal(acosClamped(1), 0);
    assert.equal(acosClamped(-1), Math.PI);
    assert.equal(acosClamped(0), Math.PI / 2);
    assert.equal(acosClamped(2), 0);
    assert.equal(acosClamped(-2), Math.PI);
    assert.equal(acosClamped(Infinity), 0);
    assert.equal(acosClamped(-Infinity), Math.PI);
    assert.ok(Number.isNaN(acosClamped(NaN)));
  });

  test('angle: asinClamped は定義域外を端点へ寄せ、NaN と -0 は伝播する', () => {
    assert.equal(asinClamped(1), Math.PI / 2);
    assert.equal(asinClamped(-1), -Math.PI / 2);
    assert.equal(asinClamped(0), 0);
    assert.ok(Object.is(asinClamped(-0), -0));
    assert.equal(asinClamped(2), Math.PI / 2);
    assert.equal(asinClamped(-2), -Math.PI / 2);
    assert.equal(asinClamped(Infinity), Math.PI / 2);
    assert.equal(asinClamped(-Infinity), -Math.PI / 2);
    assert.ok(Number.isNaN(asinClamped(NaN)));
  });

}
