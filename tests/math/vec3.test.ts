// vec3.ts のスモークテスト(基本演算)。理論値(解析的に自明な値)で検証。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import {
  add, cross, distSq, dot, finiteNonzeroVec, finiteVec, frozenVec, len, len3, lenSq, lenSq3, norm, rotateAxis,
  scale, sub, unitVec, v3,
} from '../../src/math/vec3';

export function register(): void {
  test('vec3: add/sub/scale', () => {
    const a = v3(1, 2, 3);
    const b = v3(4, 5, 6);
    assert.deepEqual(add(a, b), { x: 5, y: 7, z: 9 });
    assert.deepEqual(sub(b, a), { x: 3, y: 3, z: 3 });
    assert.deepEqual(scale(a, 2), { x: 2, y: 4, z: 6 });
  });

  test('vec3: finiteVec は NaN / Infinity を含む成分を落とす', () => {
    assert.equal(finiteVec(v3(1, -2, 3)), true);
    assert.equal(finiteVec(v3(Number.NaN, 0, 0)), false);
    assert.equal(finiteVec(v3(0, Number.POSITIVE_INFINITY, 0)), false);
    assert.equal(finiteVec(v3(0, 0, Number.NEGATIVE_INFINITY)), false);
  });

  test('vec3: finiteNonzeroVec は有限で長さが 1e-12 を超えるベクトルだけを通す', () => {
    assert.equal(finiteNonzeroVec(v3(1, 0, 0)), true);
    assert.equal(finiteNonzeroVec(v3(0, 0, 1e-6)), true);
    assert.equal(finiteNonzeroVec(v3(2e-12, 0, 0)), true);
    assert.equal(finiteNonzeroVec(v3(1e-12, 0, 0)), false);
    assert.equal(finiteNonzeroVec(v3(0, 0, 0)), false);
    assert.equal(finiteNonzeroVec(v3(-0, -0, -0)), false);
    assert.equal(finiteNonzeroVec(v3(Number.NaN, 0, 0)), false);
    assert.equal(finiteNonzeroVec(v3(0, Number.POSITIVE_INFINITY, 0)), false);
    assert.equal(finiteNonzeroVec(v3(0, 0, Number.NEGATIVE_INFINITY)), false);
    // 成分は有限でも長さが溢れる場合は落とす。
    assert.equal(finiteNonzeroVec(v3(1.5e308, 1.5e308, 1.5e308)), false);
  });

  test('vec3: frozenVec は成分を写した凍結済みの新しいオブジェクトを返す', () => {
    const source = v3(1, -0, Number.NaN);
    const copy = frozenVec(source);
    assert.notEqual(copy, source);
    assert.equal(copy.x, 1);
    assert.ok(Object.is(copy.y, -0));
    assert.ok(Number.isNaN(copy.z));
    assert.equal(Object.isFrozen(copy), true);
    assert.equal(Object.isFrozen(source), false);
  });

  test('vec3: unitVec は hypot で割って単位化する', () => {
    assert.deepEqual(unitVec(v3(3, 4, 0)), { x: 0.6, y: 0.8, z: 0 });
    assert.deepEqual(unitVec(v3(0, 0, -2)), { x: 0, y: 0, z: -1 });
    // finiteNonzeroVec の境界のすぐ上でも単位化できる。
    assert.deepEqual(unitVec(v3(2e-12, 0, 0)), { x: 1, y: 0, z: 0 });
    // 長さの2乗が溢れる大きさでも hypot なら単位化できる。
    assert.deepEqual(unitVec(v3(1e200, 0, 0)), { x: 1, y: 0, z: 0 });
    assert.equal(unitVec(v3(3e200, 4e200, 0)).y, 0.8);
    // -0 の符号は保たれる。
    assert.ok(Object.is(unitVec(v3(-0, 1, 0)).x, -0));
  });

  test('vec3: dot/cross of orthonormal basis', () => {
    const x = v3(1, 0, 0);
    const y = v3(0, 1, 0);
    const z = v3(0, 0, 1);
    assert.equal(dot(x, y), 0);
    assert.deepEqual(cross(x, y), z);
  });

  test('vec3: dot は x→y→z の順で成分積を足す', () => {
    const a = v3(1, 2, 3);
    assert.equal(dot(a, a), 14);
    assert.equal(dot(a, v3(-1, -2, -3)), -14);
    // 加算順序が結果を決める例: ((1e16 + 1) - 1e16) = 0。
    assert.equal(dot(v3(1e16, 1, -1e16), v3(1, 1, 1)), 0);
    assert.ok(Object.is(dot(v3(-0, -0, -0), v3(1, 1, 1)), -0));
    assert.ok(Number.isNaN(dot(v3(Number.NaN, 0, 0), a)));
    assert.equal(dot(v3(Number.POSITIVE_INFINITY, 0, 0), v3(1, 0, 0)), Number.POSITIVE_INFINITY);
    assert.ok(Number.isNaN(dot(v3(Number.POSITIVE_INFINITY, 0, 0), v3(0, 1, 0))));
  });

  test('vec3: distSq は 2 点間の距離の 2 乗', () => {
    assert.equal(distSq(v3(1, 2, 3), v3(4, 6, 3)), 25);
    assert.equal(distSq(v3(-1, 0, 2), v3(-1, 0, 2)), 0);
  });

  test('vec3: len/norm', () => {
    assert.equal(len(v3(3, 4, 0)), 5);
    const n = norm(v3(0, 0, 0));
    assert.deepEqual(n, { x: 0, y: 0, z: 0 }, 'ゼロベクトルの正規化は安全にゼロを返す');
    const n2 = norm(v3(5, 0, 0));
    assert.equal(n2.x, 1);
  });

  test('vec3: lenSq3/len3 は成分形で lenSq/len と一致する', () => {
    assert.equal(lenSq3(3, 4, 0), 25);
    assert.equal(len3(3, 4, 0), 5);
    assert.equal(lenSq3(0, 0, 0), 0);
    assert.equal(len3(0, 0, 0), 0);
    // 符号は2乗で消える。-0 でも +0 になる。
    assert.ok(Object.is(lenSq3(-0, -0, -0), 0));
    assert.ok(Object.is(len3(-0, 0, -0), 0));
    assert.equal(lenSq3(-1, 2, -2), lenSq(v3(-1, 2, -2)));
    assert.equal(len3(-1, 2, -2), len(v3(-1, 2, -2)));
    // hypot ではないので、2乗が溢れる大きさでは Infinity になる(len と同じ)。
    assert.equal(lenSq3(1e200, 0, 0), Number.POSITIVE_INFINITY);
    assert.equal(len3(1e200, 0, 0), Number.POSITIVE_INFINITY);
    // 2乗がアンダーフローする大きさでは 0 になる。
    assert.equal(lenSq3(1e-200, 0, 0), 0);
    assert.equal(len3(1e-200, 0, 0), 0);
    // NaN / Infinity はそのまま伝播する。
    assert.ok(Number.isNaN(lenSq3(Number.NaN, 0, 0)));
    assert.ok(Number.isNaN(len3(0, Number.NaN, 0)));
    assert.equal(lenSq3(Number.POSITIVE_INFINITY, 0, 0), Number.POSITIVE_INFINITY);
    assert.equal(len3(0, 0, Number.NEGATIVE_INFINITY), Number.POSITIVE_INFINITY);
  });

  test('vec3: rotateAxis 90deg about Y maps +X to -Z (right-handed)', () => {
    const r = rotateAxis(v3(1, 0, 0), v3(0, 1, 0), Math.PI / 2);
    assert.ok(Math.abs(r.x) < 1e-12);
    assert.ok(Math.abs(r.y) < 1e-12);
    assert.ok(Math.abs(r.z - -1) < 1e-12);
  });
}
