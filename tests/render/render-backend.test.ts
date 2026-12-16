// 描画バックエンドの判定と、利用者への示し方の決定を固定する(SPEC「描画バックエンド」)。
// WebGPU で描けていれば無通知、WebGL2 へ落ちていれば通知、どちらの基盤も無ければ
// エラーで止まる、という対応がここで検査できる。あわせて、WebGPU の初期化後に
// 初回利用が失敗したら WebGL2 で組み直す、という起動の進め方もここで固定する。
import * as assert from 'node:assert/strict';
import {
  renderBackendKindOf, renderBackendNoticeOf, renderBackendStartupOf,
} from '../../src/render/render-backend';
import { test } from '../harness';

export function register(): void {
  test('render backend: WebGPU フラグが立てば webgpu', () => {
    assert.equal(renderBackendKindOf(true, false), 'webgpu');
    // 両方立つ入力でも、第一の基盤である WebGPU を採る。
    assert.equal(renderBackendKindOf(true, true), 'webgpu');
  });

  test('render backend: WebGL フラグだけなら webgl2', () => {
    assert.equal(renderBackendKindOf(false, true), 'webgl2');
  });

  test('render backend: どちらのフラグも無ければ unavailable', () => {
    assert.equal(renderBackendKindOf(false, false), 'unavailable');
  });

  test('render backend: バックエンドごとに示し方が決まる', () => {
    assert.equal(renderBackendNoticeOf('webgpu'), 'none');
    assert.equal(renderBackendNoticeOf('webgl2'), 'fallback-notice');
    assert.equal(renderBackendNoticeOf('unavailable'), 'unavailable-error');
  });

  test('render backend: WebGPU で初回利用が通ればそのまま進む', () => {
    assert.equal(renderBackendStartupOf('webgpu', true), 'keep');
  });

  test('render backend: WebGPU で初回利用が失敗したら WebGL2 で組み直す', () => {
    // 初期化は済んでいてもデバイスが失われている場合で、致命扱いにしない(SPEC「描画バックエンド」)。
    assert.equal(renderBackendStartupOf('webgpu', false), 'retry-webgl2');
  });

  test('render backend: WebGL2 で初期化されていたら組み直さない', () => {
    // 組み直す先が無いので、初回利用の成否によらずそのまま進む。
    assert.equal(renderBackendStartupOf('webgl2', true), 'keep');
    assert.equal(renderBackendStartupOf('webgl2', false), 'keep');
    assert.equal(renderBackendStartupOf('unavailable', false), 'keep');
  });
}
