import * as assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { withClearColor, type ClearColorRenderer } from '../../src/render/pipeline/clear-color';
import { test } from '../harness';

// クリア色とアルファだけを持つ偽レンダラ。setClearColor は three と同じく
// 数値でも Color でも受け、内部では Color として保持する。
function fakeRenderer(color: number, alpha: number): ClearColorRenderer & { color: THREE.Color; alpha: number } {
  const renderer = {
    color: new THREE.Color(color),
    alpha,
    getClearColor(target: THREE.Color): THREE.Color { return target.copy(renderer.color); },
    getClearAlpha(): number { return renderer.alpha; },
    setClearColor(next: number | THREE.Color, nextAlpha: number): void {
      renderer.color.set(next);
      renderer.alpha = nextAlpha;
    },
  };
  return renderer;
}

export function register(): void {
  test('clear color: body のあいだだけ設定値が効き、終わると元の色・アルファへ戻る', () => {
    const renderer = fakeRenderer(0x112233, 0.5);
    withClearColor(renderer, 0x000000, 0, () => {
      assert.strictEqual(renderer.color.getHex(), 0x000000);
      assert.strictEqual(renderer.alpha, 0);
    });
    assert.strictEqual(renderer.color.getHex(), 0x112233);
    assert.strictEqual(renderer.alpha, 0.5);
  });

  test('clear color: body が例外を投げても元の色・アルファへ戻る', () => {
    const renderer = fakeRenderer(0x112233, 0.5);
    assert.throws(() => {
      withClearColor(renderer, 0xffffff, 1, () => { throw new Error('body failure'); });
    }, /body failure/);
    assert.strictEqual(renderer.color.getHex(), 0x112233);
    assert.strictEqual(renderer.alpha, 0.5);
  });

  test('clear color: Color 引数でも設定でき、元の色・アルファへ戻る', () => {
    const renderer = fakeRenderer(0x112233, 0.5);
    const emptyDepth = new THREE.Color().setScalar(0.25);
    withClearColor(renderer, emptyDepth, 1, () => {
      assert.strictEqual(renderer.color.r, 0.25);
      assert.strictEqual(renderer.color.g, 0.25);
      assert.strictEqual(renderer.color.b, 0.25);
      assert.strictEqual(renderer.alpha, 1);
    });
    assert.strictEqual(renderer.color.getHex(), 0x112233);
    assert.strictEqual(renderer.alpha, 0.5);
  });

  test('clear color: 入れ子でも内側の復元が外側の設定へ戻り、外側の復元が元の色へ戻る', () => {
    const renderer = fakeRenderer(0x112233, 0.5);
    withClearColor(renderer, 0x000000, 0, () => {
      withClearColor(renderer, 0xffffff, 1, () => {
        assert.strictEqual(renderer.color.getHex(), 0xffffff);
        assert.strictEqual(renderer.alpha, 1);
      });
      assert.strictEqual(renderer.color.getHex(), 0x000000);
      assert.strictEqual(renderer.alpha, 0);
    });
    assert.strictEqual(renderer.color.getHex(), 0x112233);
    assert.strictEqual(renderer.alpha, 0.5);
  });
}
