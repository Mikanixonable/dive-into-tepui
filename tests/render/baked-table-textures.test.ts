// 焼き込んだ表の半精度テクスチャ(baked-table-textures.ts)の契約テスト。
// 直射表・天空光表が共有する構築パラメータと、所有分の解放を見る。
import * as assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { BakedTableTextures } from '../../src/render/pipeline/baked-table-textures';
import { test } from '../harness';

export function register(): void {
  test('baked-table-textures: 中身は半精度の 16bit 列で、引かれ方は線形・端へ張り付き', () => {
    const textures = new BakedTableTextures();
    const data = new Float32Array([0, 0.5, 1, 1, 2, -0.25, 0.1, 1]);
    const texture = textures.create(data, 2, 1);
    assert.equal(texture.image.width, 2);
    assert.equal(texture.image.height, 1);
    assert.ok(texture.image.data instanceof Uint16Array);
    assert.deepEqual(
      [...(texture.image.data as Uint16Array)],
      [...data].map((value) => THREE.DataUtils.toHalfFloat(value)),
    );
    assert.equal(texture.format, THREE.RGBAFormat);
    assert.equal(texture.type, THREE.HalfFloatType);
    assert.equal(texture.mapping, THREE.UVMapping);
    assert.equal(texture.wrapS, THREE.ClampToEdgeWrapping);
    assert.equal(texture.wrapT, THREE.ClampToEdgeWrapping);
    assert.equal(texture.magFilter, THREE.LinearFilter);
    assert.equal(texture.minFilter, THREE.LinearFilter);
    assert.equal(texture.anisotropy, 1);
    assert.ok(texture.version > 0, 'needsUpdate が立っていない');
    textures.dispose();
  });

  test('baked-table-textures: dispose は作った全部を 1 回だけ解放する', () => {
    const textures = new BakedTableTextures();
    const empty = textures.create(new Float32Array([1, 1, 1, 1]), 1, 1);
    const table = textures.create(new Float32Array(2 * 2 * 4), 2, 2);
    const disposed: THREE.DataTexture[] = [];
    for (const texture of [empty, table]) {
      texture.addEventListener('dispose', () => disposed.push(texture));
    }
    textures.dispose();
    assert.deepEqual(new Set(disposed), new Set([empty, table]));
    // 所有は空になっているので、もう一度呼んでも解放し直さない。
    textures.dispose();
    assert.equal(disposed.length, 2);
  });
}
