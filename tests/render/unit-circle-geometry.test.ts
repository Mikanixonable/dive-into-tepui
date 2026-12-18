import * as assert from 'node:assert/strict';
import { unitCircleGeometry } from '../../src/render/unit-circle-geometry';
import { test } from '../harness';

export function register(): void {
  test('unit circle geometry: segments + 1 点で閉じ、各点は XY 平面の単位円上にある', () => {
    for (const segments of [4, 64, 96, 128]) {
      const geometry = unitCircleGeometry(segments);
      const position = geometry.getAttribute('position');
      assert.strictEqual(position.itemSize, 3);
      assert.strictEqual(position.count, segments + 1);
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        assert.strictEqual(position.getX(i), Math.fround(Math.cos(a)));
        assert.strictEqual(position.getY(i), Math.fround(Math.sin(a)));
        assert.strictEqual(position.getZ(i), 0);
      }
      // 終点は角度 2π の点で、始点へ戻って折れ線が閉じる(sin 2π は 0 でない)。
      assert.strictEqual(position.getX(segments), position.getX(0));
      assert.strictEqual(position.getY(segments), Math.fround(Math.sin(Math.PI * 2)));
      geometry.dispose();
    }
  });

  test('unit circle geometry: 呼び出しごとに新しいジオメトリを返し、解放は持ち主に残る', () => {
    const first = unitCircleGeometry(8);
    const second = unitCircleGeometry(8);
    assert.notStrictEqual(first, second);
    assert.notStrictEqual(first.getAttribute('position'), second.getAttribute('position'));
    first.dispose();
    second.dispose();
  });
}
