// 鍵付き GuideCurve の集合(guide-curve-set.ts)の契約テスト。
// 軌道ガイド線・軌道標識の軌道線が共有する、曲線の生成・保持・破棄を見る。
import * as assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { GuideCurveSet } from '../../src/render/celestial/orbit-guide/guide-curve-set';
import type { LineStyle } from '../../src/render/lines/line-style';
import { test } from '../harness';

const STYLE: LineStyle = { color: 0xffffff, opacity: 1, renderOrder: 0 };

export function register(): void {
  test('guide-curve-set: 同じ鍵は同じ曲線を返し、シーンへは1回だけ加える', () => {
    const scene = new THREE.Scene();
    const curves = new GuideCurveSet(scene);
    const first = curves.curveFor('a', STYLE);
    assert.equal(curves.curveFor('a', STYLE), first);
    assert.notEqual(curves.curveFor('b', STYLE), first);
    assert.equal(scene.children.length, 2);
    assert.equal(first.line.parent, scene);
    curves.dispose();
  });

  test('guide-curve-set: retainOnly は宣言に無い鍵の曲線だけを外して破棄する', () => {
    const scene = new THREE.Scene();
    const curves = new GuideCurveSet(scene);
    const kept = curves.curveFor('a', STYLE);
    const dropped = curves.curveFor('b', STYLE);
    curves.retainOnly([{ key: 'a' }]);
    assert.equal(kept.line.parent, scene);
    assert.equal(dropped.line.parent, null);
    assert.equal(curves.curveFor('a', STYLE), kept);
    // 破棄された鍵は、次に出てきたときに組み直される。
    assert.notEqual(curves.curveFor('b', STYLE), dropped);
    curves.dispose();
  });

  test('guide-curve-set: samplePoints は曲線が無い鍵では空、dispose 後は組み直せる', () => {
    const scene = new THREE.Scene();
    const curves = new GuideCurveSet(scene);
    assert.deepEqual(curves.samplePoints('a', 4), []);
    const curve = curves.curveFor('a', STYLE);
    // まだ sync していない曲線は点列を持たない。
    assert.deepEqual(curves.samplePoints('a', 4), []);
    curves.dispose();
    assert.equal(curve.line.parent, null);
    assert.equal(scene.children.length, 0);
    // 所有は空になっているので、もう一度呼んでも解放し直さない。
    curves.dispose();
    assert.notEqual(curves.curveFor('a', STYLE), curve);
    curves.dispose();
  });
}
