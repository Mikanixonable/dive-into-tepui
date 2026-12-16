// color.ts の性質テスト。期待値の正本は「0xRRGGBB の数値を、6桁にゼロ埋めした
// '#rrggbb' の文字列にする」という色表記の定義で、コードの現状ではない。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { hexColorString } from '../../src/math/color';

export function register(): void {
  test('color: hexColorString は 0xRRGGBB を #rrggbb にし、足りない桁をゼロ埋めする', () => {
    assert.equal(hexColorString(0), '#000000');
    assert.equal(hexColorString(0x00000f), '#00000f');
    assert.equal(hexColorString(0x00ff00), '#00ff00');
    assert.equal(hexColorString(0x3b82f6), '#3b82f6');
    assert.equal(hexColorString(0xffffff), '#ffffff');
  });

  test('color: hexColorString は範囲外の値を丸め込まない', () => {
    assert.equal(hexColorString(0x1000000), '#1000000');
    assert.equal(hexColorString(-1), '#0000-1');
  });
}
