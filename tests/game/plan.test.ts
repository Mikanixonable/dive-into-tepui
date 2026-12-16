// 計画の区間長・アプシス高度が、その場で最も強く引く天体を中心として求まることの回帰。
import { solarSystemParts, stateOf } from '../physics/test-helpers';
import * as assert from 'node:assert/strict';
import { MU_EARTH, MU_MOON, R_EARTH, R_MOON } from '../../src/game/celestial/solar-system/earth-system';
import { strongestAttractor } from '../../src/physics/attractor';
import { apsisAltitudes, keplerPeriod, orbitalElementsOf } from '../../src/physics/elements';
import { kinematicState } from '../../src/physics/kinematic-state';
import { add, v3 } from '../../src/math/vec3';
import { orbitPeriodOf, Plan, type NavigationCommandGoal } from '../../src/game/plan/plan';
import { test } from '../harness';

const COMMAND_GOAL: NavigationCommandGoal = { targetId: 'earth', maxDeltaV: null };

export function register(): void {
  test('plan: 月周回の区間長・アプシスが月中心の状態と重力定数で求まる', () => {
    const parts = solarSystemParts();
    const system = parts.system;
    const t = 12345;
    const radius = R_MOON + 100_000;
    const relativeR = v3(radius, 0, 0);
    const relativeV = v3(0, 0, Math.sqrt(MU_MOON / radius));
    const moonState = stateOf(parts, 'moon', t);
    const state = kinematicState<'eci'>(
      t,
      add(moonState.r, relativeR),
      add(moonState.v, relativeV),
    );
    const celestialBodies = system.celestialMotions;

    // 中心天体は設定ではなく状態から決まる。地球の μ で計算すると周期は約 1/9 になる。
    const center = strongestAttractor(state.r, celestialBodies, t);
    assert.equal(center.id, 'moon');

    const expected = keplerPeriod(radius, MU_MOON);
    assert.ok(Math.abs(orbitPeriodOf(state, celestialBodies, t) - expected) / expected < 1e-10);

    const plan = Plan.create();
    const orbitDisplayDuration = { durationSec: (referencePeriod: number) => referencePeriod };
    assert.ok(Math.abs(plan.nodeTimeRange(0, state, system.celestialMotions, orbitDisplayDuration).max - (t + expected)) < 1e-6);

    const el = orbitalElementsOf(state, center, t)!;
    assert.equal(el.center.def.mu, MU_MOON);
    const apsis = apsisAltitudes(el);
    assert.ok(Math.abs(apsis.pe - 100_000) < 1, `近点高度: ${apsis.pe}`);
    assert.ok(Math.abs(apsis.ap - 100_000) < 1, `遠点高度: ${apsis.ap}`);
  });

  test('plan: 近地点付近の遷移軌道の区間長が近地点半径の円軌道周期に短縮されない', () => {
    const { system } = solarSystemParts();
    const t = 6789;
    const rp = R_EARTH + 400e3;
    const ra = R_EARTH + 35_000e3;
    const a = (rp + ra) / 2;
    const vp = Math.sqrt(MU_EARTH * (2 / rp - 1 / a));
    const state = kinematicState<'eci'>(t, v3(rp, 0, 0), v3(0, 0, vp));
    const celestialBodies = system.celestialMotions;

    const expected = keplerPeriod(a, MU_EARTH);
    const actual = orbitPeriodOf(state, celestialBodies, t);
    assert.ok(Math.abs(actual - expected) / expected < 1e-6, `周期: ${actual}, 期待値: ${expected}`);

    const circularAtPerigee = keplerPeriod(rp, MU_EARTH);
    assert.ok(actual > circularAtPerigee * 2, `近地点半径基準の円軌道周期に短縮されている: ${actual}`);
  });

  test('plan: nodeTimeRange の上限は、選んだ表示期間ぶん起点より先になる', () => {
    const { system } = solarSystemParts();
    const t = 1000;
    const rp = R_EARTH + 400e3;
    const state = kinematicState<'eci'>(t, v3(rp, 0, 0), v3(0, 0, Math.sqrt(MU_EARTH / rp)));

    const plan = Plan.create();

    // 固定プリセット相当のスタブ: 参照期間によらず一定値を返す
    const fixedDuration = { durationSec: () => 86400 };
    assert.equal(plan.nodeTimeRange(0, state, system.celestialMotions, fixedDuration).max, t + 86400);
  });

  test('plan: 起点が凍結されるのはノードがある間だけ', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const later = kinematicState<'eci'>(100, v3(R_EARTH + 500e3, 0, 0), v3(0, 0, 7600));
    const plan = Plan.create();

    // ノードが1件も無い間は、起点は毎回渡された自機状態そのもの。
    assert.equal(plan.anchorOr(ship), ship);
    assert.equal(plan.serialize(), null);

    // 1件目を置いた時点で起点が凍結し、以降 anchorOr の引数は無視される。
    plan.addNode(kinematicState<'eci'>(50, ship.r, ship.v), ship);
    assert.equal(plan.nodes.length, 1);
    assert.equal(plan.anchorOr(later), ship);

    // 最後のノードが消えると起点も一緒に落ちる。
    plan.removeNode(0);
    assert.equal(plan.serialize(), null);
    assert.equal(plan.anchorOr(later), later);
  });

  test('plan: 全ノードを消化すると起点も落ちる', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const reached = kinematicState<'eci'>(60, v3(R_EARTH + 410e3, 0, 0), v3(0, 0, 7660));
    const plan = Plan.create();
    plan.addNode(kinematicState<'eci'>(50, ship.r, ship.v), ship);

    plan.consumeNodesUpTo(55, reached);
    assert.equal(plan.nodes.length, 0);
    assert.equal(plan.serialize(), null);
  });

  test('plan: nodeIndexFor は挿入位置を先に答え、起点以前なら -1 を返す', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const plan = Plan.create();

    // ノードが1件も無い計画では、起点より後はどの時刻も先頭になる。
    assert.equal(plan.nodeIndexFor(50, plan.anchorOr(ship)), 0);
    assert.equal(plan.nodeIndexFor(0, plan.anchorOr(ship)), -1);
    assert.equal(plan.nodeIndexFor(-10, plan.anchorOr(ship)), -1);

    // 先に答えた位置と、実際に置いたときの位置は一致する。
    const first = kinematicState<'eci'>(100, ship.r, ship.v);
    const firstIdx = plan.nodeIndexFor(first.t, plan.anchorOr(ship));
    plan.addNode(first, ship);
    assert.equal(plan.nodes[firstIdx], first);

    const second = kinematicState<'eci'>(300, ship.r, ship.v);
    const secondIdx = plan.nodeIndexFor(second.t, plan.anchorOr(ship));
    assert.equal(secondIdx, 1);
    plan.addNode(second, ship);
    assert.equal(plan.nodes[secondIdx], second);

    // 既存ノードの間を指すと、その位置から後ろを置き換える番号になる。
    assert.equal(plan.nodeIndexFor(200, plan.anchorOr(ship)), 1);
    assert.equal(plan.nodeIndexFor(400, plan.anchorOr(ship)), 2);

    // 判定に使う起点は引数で決まるので、これから効く起点を渡せばその起点で答える。
    const laterAnchor = kinematicState<'eci'>(250, ship.r, ship.v);
    assert.equal(plan.nodeIndexFor(200, laterAnchor), -1);
  });

  test('plan: 航行指令の到着は末尾ノードの時刻として記録され、直列化で往復する', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const plan = Plan.create();
    assert.equal(plan.navigationCommandArrival, null);

    plan.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    assert.equal(plan.navigationCommandArrival, 900);

    const restored = Plan.deserialize(plan.serialize()!);
    assert.equal(restored.navigationCommandArrival, 900);
    assert.deepEqual(restored.serialize(), plan.serialize());
  });

  test('plan: 航行指令の記録は手編集で消え、途中の消化では残る', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const plan = Plan.create();
    plan.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);

    // 途中のノードを消化しても、到着ノードが残るあいだ記録は残る。
    plan.consumeNodesUpTo(100, depart);
    assert.equal(plan.navigationCommandArrival, 900);

    // 到着ノードを消化すると、計画ごと記録も消える。
    plan.consumeNodesUpTo(900, arrive);
    assert.equal(plan.navigationCommandArrival, null);
  });

  test('plan: 航行指令の記録はノードの追加・差し替え・削除・破棄で消える', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const edited = kinematicState<'eci'>(900, ship.r, v3(0, 0, 7600));

    const added = Plan.create();
    added.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    added.addNode(kinematicState<'eci'>(1200, ship.r, ship.v), ship);
    assert.equal(added.navigationCommandArrival, null);

    const replaced = Plan.create();
    replaced.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    replaced.replaceNode(1, edited);
    assert.equal(replaced.navigationCommandArrival, null);

    const removed = Plan.create();
    removed.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    removed.removeNode(1);
    assert.equal(removed.navigationCommandArrival, null);

    const cleared = Plan.create();
    cleared.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    cleared.clear();
    assert.equal(cleared.navigationCommandArrival, null);

    const interrupted = Plan.create();
    interrupted.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    interrupted.interruptNavigationCommand();
    assert.equal(interrupted.navigationCommandArrival, null);
    assert.equal(interrupted.nodes.length, 2);
  });

  test('plan: 末尾を保つ書き換えでは指令の記録が残り、末尾が変われば消える', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const correction = kinematicState<'eci'>(200, ship.r, ship.v);

    // 修正ノードを先頭へ挿す書き換えは、到着ノードを保つので記録が残る。
    const kept = Plan.create();
    kept.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    kept.replaceAll(ship, [correction, depart, arrive]);
    assert.equal(kept.navigationCommandArrival, 900);

    // 末尾を別の時刻へ書き換えると、記録は古いものとして消える。
    const changed = Plan.create();
    changed.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    changed.replaceAll(ship, [depart, kinematicState<'eci'>(1500, ship.r, ship.v)]);
    assert.equal(changed.navigationCommandArrival, null);
  });

  test('plan: 中断した指令の目標と制約は残り、進行中のあいだは問いかけに出ない', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const plan = Plan.create();
    plan.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);

    // 進行中の指令は問いかけの対象にならない。
    assert.equal(plan.interruptedNavigationCommand, null);

    // 中断すると到着の記録は消えるが、目標と制約は問いかけのために残る。ノード列も残る。
    plan.interruptNavigationCommand();
    assert.equal(plan.navigationCommandArrival, null);
    assert.deepEqual(plan.interruptedNavigationCommand, COMMAND_GOAL);
    assert.equal(plan.nodes.length, 2);

    // 取り消すと目標と制約も消える。ノード列は残る。
    plan.cancelNavigationCommand();
    assert.equal(plan.interruptedNavigationCommand, null);
    assert.equal(plan.nodes.length, 2);
  });

  test('plan: 中断した指令の目標と制約は手編集でも残る', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const edited = kinematicState<'eci'>(900, ship.r, v3(0, 0, 7600));

    const added = Plan.create();
    added.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    added.addNode(kinematicState<'eci'>(1200, ship.r, ship.v), ship);
    assert.deepEqual(added.interruptedNavigationCommand, COMMAND_GOAL);

    const replaced = Plan.create();
    replaced.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    replaced.replaceNode(1, edited);
    assert.deepEqual(replaced.interruptedNavigationCommand, COMMAND_GOAL);

    const removed = Plan.create();
    removed.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    removed.removeNode(0);
    assert.deepEqual(removed.interruptedNavigationCommand, COMMAND_GOAL);

    const cleared = Plan.create();
    cleared.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    cleared.clear();
    assert.deepEqual(cleared.interruptedNavigationCommand, COMMAND_GOAL);
  });

  test('plan: 指令の到着ノードを消化すると目標と制約も消える', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const plan = Plan.create();
    plan.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    plan.consumeNodesUpTo(900, arrive);
    assert.equal(plan.navigationCommandArrival, null);
    assert.equal(plan.interruptedNavigationCommand, null);
  });

  test('plan: 指令の目標と制約は直列化で往復し、中断したままの記録は復元しない', () => {
    const ship = kinematicState<'eci'>(0, v3(R_EARTH + 400e3, 0, 0), v3(0, 0, 7670));
    const depart = kinematicState<'eci'>(100, ship.r, ship.v);
    const arrive = kinematicState<'eci'>(900, ship.r, ship.v);
    const plan = Plan.create();
    plan.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    const restored = Plan.deserialize(plan.serialize()!);
    assert.equal(restored.navigationCommandArrival, 900);
    assert.equal(restored.interruptedNavigationCommand, null);
    assert.deepEqual(restored.serialize(), plan.serialize());

    // 中断したまま保存された目標と制約は、問いかけが開いていない状態では引き継がない。
    const interrupted = Plan.create();
    interrupted.applyNavigationCommand(ship, [depart, arrive], COMMAND_GOAL);
    interrupted.interruptNavigationCommand();
    const restoredInterrupted = Plan.deserialize(interrupted.serialize()!);
    assert.equal(restoredInterrupted.interruptedNavigationCommand, null);

    // 目標と制約の無い古い記録は、そのまま復元する。
    const anchor = { t: 0, r: { x: ship.r.x, y: 0, z: 0 }, v: { x: 0, y: 7670, z: 0 } };
    const node = { t: 900, r: { x: ship.r.x, y: 0, z: 0 }, v: { x: 0, y: 7670, z: 0 } };
    const legacy = Plan.deserialize({ anchor, nodes: [node], navigationCommandArrival: 900 });
    assert.equal(legacy.navigationCommandArrival, 900);
    assert.equal(legacy.interruptedNavigationCommand, null);
  });
}
