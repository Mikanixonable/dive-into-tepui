// 役割ごとの天体一覧の回帰テスト: 一覧が宣言順を守り、天体1体が pivot ごとに
// 引き直した値と一致すること。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { R_EARTH_EQ } from '../../src/game/celestial/solar-system/earth-system';
import { len, sub } from '../../src/math/vec3';
import { freshSolarSystemParts, positionOf, solarSystemParts, type SolarSystemParts } from './test-helpers';

export function register(): void {
  const system = solarSystemParts().system;

  test('celestialMotions: 宣言順を保ち、主要天体を含み、地球の半径は赤道半径 R_EARTH_EQ', () => {
    const celestialBodies = system.celestialMotions;
    const ids = celestialBodies.map((b) => b.id);
    assert.equal(new Set(ids).size, ids.length, 'celestialMotions IDs should be unique');
    assert.equal(ids[0], 'earth');
    assert.equal(ids.at(-1), 'sun');
    for (const id of ['earth', 'moon', 'jupiter', 'sun']) {
      assert.ok(ids.includes(id), `${id} should be declared`);
    }
    assert.equal(celestialBodies[0]!.def.radius, R_EARTH_EQ);
  });

  test('celestialMotions: 登録された全天体の radius は有限で正', () => {
    for (const body of system.celestialMotions) {
      assert.ok(Number.isFinite(body.def.radius) && body.def.radius > 0, `${body.id} の radius`);
    }
  });

  test('celestialMotions: gravityMotions は mu が 0 でない天体だけを宣言順で返す', () => {
    const gravity = system.gravityMotions;
    assert.ok(gravity.every((b) => b.def.mu !== 0));
    const expected = system.celestialMotions.filter((b) => b.def.mu !== 0).map((b) => b.id);
    assert.deepEqual(gravity.map((b) => b.id), expected);
    assert.ok(gravity.length > 0);
  });

  test('celestialMotions: gravityMotions の要素は celestialMotions と同一参照になる', () => {
    const t = 4321;
    const all = new Map(system.celestialMotions.map((b) => [b.id, b]));
    for (const g of system.gravityMotions) {
      const a = all.get(g.id)!;
      assert.deepEqual(g.stateAt(t).r, a.stateAt(t).r);
      assert.deepEqual(g.stateAt(t).v, a.stateAt(t).v);
      assert.equal(g.stateAt(t).t, t);
      assert.equal(g.def.mu, a.def.mu);
      assert.equal(g.def.radius, a.def.radius);
    }
  });

  test('celestialMotions: 異なる pivot では引き直され、値が変わる', () => {
    const w = solarSystemParts().system;
    const moon = w.celestialMotions.find((x) => x.id === 'moon')!;
    const moonA = moon.stateAt(0).r;
    const moonB = moon.stateAt(3 * 86400).r;
    assert.ok(len(sub(moonA, moonB)) > 1e6, `月が動いていない: ${len(sub(moonA, moonB))}`);
    // 直近 pivot を巡回で保持するので、古い pivot を引き直しても同じ値が返る。
    assert.deepEqual(moon.stateAt(0).r, moonA);
  });

  test('celestialMotions: 同じ元期で組み直せば、同じ時刻の位置も地球の自転位相も一致する', () => {
    const a = solarSystemParts();
    const b = freshSolarSystemParts();
    const moonB = b.system.celestialMotions.find((x) => x.id === 'moon')!.stateAt(5000).r;
    assert.deepEqual(a.system.celestialMotions.find((x) => x.id === 'moon')!.stateAt(5000).r, moonB);
    const earthSpin = (parts: SolarSystemParts) =>
      parts.system.celestialMotions.find((x) => x.id === 'earth')!.orientationAt(5000)!.spinAngle;
    assert.equal(earthSpin(a), earthSpin(b));
    // 窓の時刻キャッシュを経由しても、個体の運動から引いた位置と同じ値を返す。
    assert.deepEqual(moonB, positionOf(b, 'moon', 5000));
  });
}
