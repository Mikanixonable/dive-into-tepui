// トップバーの次の出来事カウントダウン(襲撃・増援と航行指令の到着)の回帰テスト。
// 予報・到着の種別で表示名が切り替わり、自動ワープ中はノードの残りが優先されることを試す。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { nextEventCountdown, raidCountdown } from '../../src/game/hud/panels/top-bar';
import type { RaidForecastSummary } from '../../src/game/raid-forecast';

function forecast(kind: 'raid' | 'reinforcement', arrivalTime: number): RaidForecastSummary {
  return { kind, arrivalTime };
}

export function register(): void {
  test('襲撃カウントダウン: 襲撃の予報があれば「襲撃まで」と到達までの残りを返す', () => {
    assert.deepEqual(raidCountdown(false, forecast('raid', 1000), 100), {
      nextEventLabel: '襲撃まで', nextEventSimRemainSec: 900,
    });
  });

  test('襲撃カウントダウン: 増援の予報があれば「増援まで」を返す', () => {
    assert.deepEqual(raidCountdown(false, forecast('reinforcement', 1000), 100), {
      nextEventLabel: '増援まで', nextEventSimRemainSec: 900,
    });
  });

  test('襲撃カウントダウン: 予報が無ければどちらも null を返す', () => {
    assert.deepEqual(raidCountdown(false, null, 100), {
      nextEventLabel: null, nextEventSimRemainSec: null,
    });
  });

  test('襲撃カウントダウン: 自動ワープ中は予報があってもどちらも null を返す', () => {
    assert.deepEqual(raidCountdown(true, forecast('raid', 1000), 100), {
      nextEventLabel: null, nextEventSimRemainSec: null,
    });
  });

  test('襲撃カウントダウン: 到達を過ぎていれば残りは 0', () => {
    assert.deepEqual(raidCountdown(false, forecast('raid', 1000), 1500), {
      nextEventLabel: '襲撃まで', nextEventSimRemainSec: 0,
    });
  });

  test('次の出来事カウントダウン: 指令の到着だけあれば「指令到着まで」と残りを返す', () => {
    assert.deepEqual(nextEventCountdown(false, null, 2000, 100), {
      nextEventLabel: '指令到着まで', nextEventSimRemainSec: 1900,
    });
  });

  test('次の出来事カウントダウン: 指令の到着が襲撃より早ければ指令を返す', () => {
    assert.deepEqual(nextEventCountdown(false, forecast('raid', 3000), 2000, 100), {
      nextEventLabel: '指令到着まで', nextEventSimRemainSec: 1900,
    });
  });

  test('次の出来事カウントダウン: 襲撃が指令より早ければ襲撃を返す', () => {
    assert.deepEqual(nextEventCountdown(false, forecast('reinforcement', 1000), 2000, 100), {
      nextEventLabel: '増援まで', nextEventSimRemainSec: 900,
    });
  });

  test('次の出来事カウントダウン: どちらも無ければどちらも null を返す', () => {
    assert.deepEqual(nextEventCountdown(false, null, null, 100), {
      nextEventLabel: null, nextEventSimRemainSec: null,
    });
  });

  test('次の出来事カウントダウン: 自動ワープ中は指令の到着があってもどちらも null を返す', () => {
    assert.deepEqual(nextEventCountdown(true, null, 2000, 100), {
      nextEventLabel: null, nextEventSimRemainSec: null,
    });
  });

  test('次の出来事カウントダウン: 指令の到着を過ぎていれば残りは 0', () => {
    assert.deepEqual(nextEventCountdown(false, null, 1000, 1500), {
      nextEventLabel: '指令到着まで', nextEventSimRemainSec: 0,
    });
  });
}
