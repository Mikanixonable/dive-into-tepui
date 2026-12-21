import * as assert from 'node:assert/strict';
import { qFromAxisAngle, qFromUnitVectors, qInvert, qMul, qRotate, LOCAL_FORWARD, LOCAL_UP } from '../../src/math/quat';
import { add, scale, v3 } from '../../src/math/vec3';
import { SHIP_MODULE_CATALOG } from '../../src/game/ship/ship-module-catalog';
import { ShipAssembly } from '../../src/game/ship/ship-assembly';
import { ShipCapabilities } from '../../src/game/ship/ship-capabilities';
import { createShipModuleInstance } from '../../src/game/ship/ship-module-instance';
import { createBasePreset, createDefaultCombatPreset } from '../../src/game/ship/ship-presets';
import { shipRenderAssembly } from '../../src/game/ship/ship-render-adapter';
import { deserializeShipAssembly, serializeShipAssembly } from '../../src/game/ship/ship-assembly-serialization';
import {
  axialMountTransform, inverseTransform, normalizedTransform, sameTransform, sideMountTransform,
  sideSlotRotation,
} from '../../src/game/ship/ship-assembly-transform';
import { test } from '../harness';
import { MAG_ROUNDS, START_SPARE_MAGS } from '../../src/game/player/ammo-spec';

// 既定カタログから試験用の module instance を組む省略形。
function module(definitionId: string, id: string, state = {}) {
  return createShipModuleInstance(SHIP_MODULE_CATALOG.require(definitionId), id, state);
}

// 組み立て木の追加・切断・移管・変換・検査の不変条件を確かめる。
export function register(): void {
  test('ship assembly: normalizedTransform は有限性とゼロ回転で失敗を分け、境界と溢れを通す', () => {
    const at = (rotation: { x: number; y: number; z: number; w: number }) =>
      normalizedTransform({ position: v3(1, 2, 3), rotation });
    assert.deepEqual(at({ x: 0, y: 0, z: 0, w: -2 }).rotation, { x: 0, y: 0, z: 0, w: -1 });
    assert.deepEqual(at({ x: 0, y: 0, z: 0, w: 2e-12 }).rotation, { x: 0, y: 0, z: 0, w: 1 });
    // 成分が有限なら長さが溢れても正規化できる。
    assert.deepEqual(
      at({ x: 1e308, y: 1e308, z: 1e308, w: 1e308 }).rotation,
      { x: 0.5, y: 0.5, z: 0.5, w: 0.5 },
    );
    assert.throws(() => at({ x: 0, y: 0, z: 0, w: 1e-12 }), /rotation must be nonzero/);
    assert.throws(() => at({ x: -0, y: -0, z: -0, w: -0 }), /rotation must be nonzero/);
    assert.throws(() => at({ x: Number.NaN, y: 0, z: 0, w: 1 }), /must be finite/);
    assert.throws(() => at({ x: 0, y: 0, z: 0, w: Number.POSITIVE_INFINITY }), /must be finite/);
  });

  test('ship assembly: 既定戦闘船は規定の HP と性能、質量を持つ', () => {
    const assembly = createDefaultCombatPreset();
    const totals = assembly.totals();
    assert.equal(assembly.role, 'ship');
    assert.equal(totals.hp, 1_000);
    assert.equal(totals.maxHp, 1_000);
    assert.equal(totals.thrust, 400_000);
    assert.equal(totals.torque, 24_000);
    assert.equal(totals.power, 1_650);
    assert.equal(totals.radiation, 4.8);
    assert.equal(totals.weaponDamage, 1);
    assert.equal(totals.fireRate, 1 / 0.06);
    assert.equal(totals.muzzleVelocity, 1_000);
    assert.equal(totals.mainFuel, 1_000);
    assert.equal(totals.mass, 1_030);
    assert.equal(totals.dryMass, 430);
    const solarLeft = assembly.graph.find(edge => edge.childId === 'solar-left');
    const solarRight = assembly.graph.find(edge => edge.childId === 'solar-right');
    const radiator = assembly.graph.find(edge => edge.childId === 'radiator');
    const dockingPort = assembly.graph.find(edge => edge.childId === 'docking-port');
    assert.equal(solarLeft?.parentId, 'main-tank');
    assert.equal(solarLeft?.sideSlot, 'side:-x');
    assert.equal(solarRight?.parentId, 'main-tank');
    assert.equal(solarRight?.sideSlot, 'side:+x');
    assert.equal(radiator?.parentId, 'main-tank');
    assert.equal(radiator?.sideSlot, 'side:-y');
    assert.equal(dockingPort?.parentId, 'main-tank');
    assert.equal(dockingPort?.sideSlot, 'side:+y');
    assert.equal(assembly.validate().valid, true);
  });

  test('ship render adapter: assembly state and world transforms become display input', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit', { hp: 40 }));
    assembly.append(module('tank-3-main', 'tank'));
    assembly.connectSide(module('radiator-standard', 'radiator', { deployed: 1 }), 'cockpit', 'side:+x');

    const rendered = shipRenderAssembly(assembly).modules;
    const cockpit = rendered.find(item => item.id === 'cockpit');
    const tank = rendered.find(item => item.id === 'tank');
    const radiator = rendered.find(item => item.id === 'radiator');
    assert.ok(cockpit !== undefined && tank !== undefined && radiator !== undefined);
    assert.equal(cockpit.modelId, 'cockpit-standard');
    assert.equal(cockpit.hp, 40);
    assert.equal(cockpit.maxHp, 100);
    assert.equal(tank.transform.position.z, -6);
    assert.equal(radiator.transform.position.x, 2.75);
    assert.equal(radiator.deployed, 1);
  });

  test('ship assembly: cockpit は後端直径6m・前端直径3mで、側面取付点は中央断面にある', () => {
    const cockpit = SHIP_MODULE_CATALOG.require('cockpit-standard');
    assert.equal(cockpit.length, 9);
    assert.equal(cockpit.diameter, 6);
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit'));
    assembly.connectSide(module('docking-port-standard', 'port'), 'cockpit', 'side:+x');
    const transform = assembly.transformOf('port');
    assert.ok(transform !== null);
    // 中央断面の左右溝の底 2.25m とポート半長 0.5m の和。
    assert.deepEqual(transform.position, v3(2.75, 0, 0));
  });

  test('ship assembly: -Z append は端面を隙間なく接続する', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'root'));
    assembly.append(module('tank-12-main', 'tank'));
    const edge = assembly.graph[0];
    assert.ok(edge !== undefined);
    assert.equal(edge.kind, 'axial');
    assert.equal(edge.childTransform.position.x, 0);
    assert.equal(edge.childTransform.position.y, 0);
    assert.equal(edge.childTransform.position.z, -10.5);
    const tankTransform = assembly.worldTransformOf('tank');
    assert.ok(tankTransform !== null);
    assert.equal(tankTransform.position.z, -10.5);
    assert.equal(assembly.validate().valid, true);
  });

  test('ship assembly: 側面接続は明示 transform を保持する', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'root'));
    const transform = { position: v3(0, 3.5, 0), rotation: qFromUnitVectors(LOCAL_FORWARD, v3(0, 1, 0)) };
    assembly.connectSide(module('dock-standard', 'dock'), 'root', transform, 'side-edge');
    assert.deepEqual(assembly.transformOf('dock'), transform);
    const sideEdge = assembly.graph[0];
    assert.ok(sideEdge !== undefined);
    assert.equal(sideEdge.id, 'side-edge');
  });

  test('ship assembly: side slot は parent/child 寸法から配置を導出し、module を差し替えられる', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('tank-6-main', 'tank'));
    assembly.connectSide(module('solar-panel-standard', 'solar'), 'tank', 'side:+y');
    const transform = assembly.transformOf('solar');
    const edge = assembly.graph[0];
    assert.ok(transform !== null && edge !== undefined);
    assert.equal(edge.sideSlot, 'side:+y');
    assert.deepEqual(transform.position, v3(0, 3.5, 0));
    const forward = qRotate(transform.rotation, LOCAL_FORWARD);
    assert.ok(Math.hypot(forward.x, forward.y - 1, forward.z) < 1e-9);
    assert.equal(assembly.validate().valid, true);

    const relocated = new ShipAssembly();
    relocated.addRoot(module('tank-6-main', 'tank'));
    relocated.connectSide(module('radiator-standard', 'radiator'), 'tank', 'side:-x');
    const relocatedTransform = relocated.transformOf('radiator');
    assert.ok(relocatedTransform !== null);
    assert.deepEqual(relocatedTransform.position, v3(-3.5, 0, 0));
    assert.equal(relocated.validate().valid, true);
  });

  test('ship assembly: docking edge は接舷面を一致させ、重複IDを安定名へ写す', () => {
    const host = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    host.addRoot(module('cockpit-standard', 'cockpit'));
    host.append(module('dock-standard', 'dock'));
    const guest = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    guest.addRoot(module('docking-port-standard', 'port'));
    guest.append(module('cockpit-standard', 'cockpit'));
    const merged = host.mergedAtDock(guest, 'dock', 'port', 'guest');
    assert.equal(merged.moduleIds.get('cockpit'), 'guest:cockpit');
    assert.equal(merged.assembly.validate().valid, true);
    assert.equal(merged.assembly.graph.find(edge => edge.id === merged.connectionId)?.kind, 'docking');
    const hostTransform = merged.assembly.worldTransformOf('dock');
    const guestTransform = merged.assembly.worldTransformOf('port');
    assert.ok(hostTransform !== null && guestTransform !== null);
    const hostPoint = add(hostTransform.position, scale(qRotate(hostTransform.rotation, LOCAL_FORWARD), 0.5));
    const guestPoint = add(guestTransform.position, scale(qRotate(guestTransform.rotation, LOCAL_FORWARD), 0.5));
    assert.ok(Math.hypot(
      hostPoint.x - guestPoint.x, hostPoint.y - guestPoint.y, hostPoint.z - guestPoint.z,
    ) < 1e-9);
    const hostUp = qRotate(hostTransform.rotation, LOCAL_UP);
    const guestUp = qRotate(guestTransform.rotation, LOCAL_UP);
    assert.ok(Math.hypot(hostUp.x - guestUp.x, hostUp.y - guestUp.y, hostUp.z - guestUp.z) < 1e-9);
    const [retained, detached] = merged.assembly.splitAt(merged.connectionId);
    assert.ok(retained.module('dock'));
    assert.ok(detached.module('port'));
    assert.equal(retained.isDockingPortOccupied('dock'), false);
    assert.equal(detached.isDockingPortOccupied('port'), false);
  });

  test('ship assembly: role は健全 cockpit と dock だけから導出し booster では変わらない', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('booster-standard', 'booster'));
    assert.equal(assembly.role, 'material');
    assembly.append(module('cockpit-standard', 'cockpit'));
    assert.equal(assembly.role, 'ship');
    assembly.connectSide(module('dock-standard', 'dock'), 'cockpit', { position: v3(2.75, 0, 0), rotation: qFromUnitVectors(LOCAL_FORWARD, v3(1, 0, 0)) });
    assert.equal(assembly.role, 'base');
    assembly.damage(200, 1, 'cockpit');
    assert.equal(assembly.role, 'material');
  });

  test('ship assembly: clone は module state を共有せず split は元を消費する', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'a'));
    assembly.append(module('tank-3-main', 'b', { fuel: 10 }));
    assembly.append(module('thruster-standard', 'c'));
    const clone = assembly.clone();
    clone.damage(10, 1, 'a');
    const moduleA = assembly.module('a');
    const splitEdge = assembly.graph[1];
    assert.ok(moduleA !== null && splitEdge !== undefined);
    assert.equal(moduleA.hp, 100);
    const [left, right] = assembly.splitAt(splitEdge.id);
    assert.deepEqual(left.moduleIds, ['a', 'b']);
    assert.deepEqual(right.moduleIds, ['c']);
    assert.equal(assembly.size, 0);
    const leftTank = left.module('b');
    assert.ok(leftTank !== null);
    assert.equal(leftTank.kind, 'tank');
    assert.equal(right.validate().valid, true);
  });

  test('ship assembly: base preset は必要な側面 dock 2個を持つ', () => {
    const assembly = createBasePreset();
    assert.equal(assembly.role, 'base');
    assert.equal(assembly.modules.filter(module => module.kind === 'dock').length, 2);
    assert.equal(assembly.modules.filter(module => module.kind === 'tank').length, 2);
    assert.equal(assembly.modules.filter(module => module.kind === 'solar_panel').length, 2);
    assert.equal(assembly.modules.filter(module => module.kind === 'radiator').length, 2);
    assert.equal(assembly.validate().valid, true);
  });

  test('ship assembly: 取り出した modules は内部 state を変更しない', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit'));
    const listed = assembly.modules;
    const listedCockpit = listed[0];
    const cockpit = assembly.module('cockpit');
    assert.ok(listedCockpit !== undefined && cockpit !== null);
    listedCockpit.setHp(0, 100);
    assert.equal(cockpit.hp, 100);
  });

  test('ship assembly: 可変 state は狭い所有 API から更新する', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('tank-3-main', 'tank', { fuel: 10 }));
    assembly.append(module('booster-standard', 'booster', { fuel: 2 }));
    assembly.append(module('radiator-standard', 'radiator', { temperature: 500 }));
    assembly.setIgnited('booster', true);
    assert.equal(assembly.consumeFuel('main', 3), 3);
    const boosterBefore = assembly.module('booster');
    assert.ok(boosterBefore !== null);
    assert.equal(boosterBefore.kind === 'booster' && boosterBefore.fuel, 2);
    assert.equal(assembly.consumeBoosterFuel('booster', 1), 1);
    const booster = assembly.module('booster');
    assert.ok(booster !== null);
    assert.equal(booster.kind, 'booster');
    assembly.setDeployment('radiator', 0.4);
    const radiator = assembly.module('radiator');
    assert.ok(radiator !== null);
    assert.equal(radiator.temperature, 500);
    assert.equal(radiator.kind, 'radiator');
  });

  test('ship assembly: 機関砲の弾薬は記録を往復し、記録に無ければ開始時の積載で読む', () => {
    const assembly = createDefaultCombatPreset();
    const gun = assembly.modules.find((module) => module.kind === 'weapon');
    assert.ok(gun?.kind === 'weapon');
    assert.deepEqual({ rounds: gun.rounds, mags: gun.mags }, { rounds: MAG_ROUNDS, mags: START_SPARE_MAGS });
    assembly.setAmmo(gun.id, { rounds: 7, mags: 5 });
    const saved = serializeShipAssembly(assembly);
    const restored = deserializeShipAssembly(saved).module(gun.id);
    assert.ok(restored?.kind === 'weapon');
    assert.deepEqual({ rounds: restored.rounds, mags: restored.mags }, { rounds: 7, mags: 5 });
    const legacy = {
      ...saved,
      modules: saved.modules.map((module) => {
        if (module.kind !== 'weapon') return module;
        const { rounds: _rounds, mags: _mags, ...rest } = module;
        return rest;
      }),
    };
    const fallback = deserializeShipAssembly(legacy).module(gun.id);
    assert.ok(fallback?.kind === 'weapon');
    assert.deepEqual({ rounds: fallback.rounds, mags: fallback.mags }, { rounds: MAG_ROUNDS, mags: START_SPARE_MAGS });
  });

  test('ship assembly: 過去の非対称 rotation を持つセーブデータも対称姿勢へマイグレーションして復元できる', () => {
    // 変更前の旧クォータニオン (qFromUnitVectors(LOCAL_FORWARD, direction))
    // 例: side:-x は direction = (-1, 0, 0), 旧クォータニオンは { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }
    const oldSaved = {
      playerOwned: true,
      modules: [
        { id: 'cockpit', definitionId: 'cockpit-standard', kind: 'cockpit' as const, hp: 100, temperature: 300 },
        { id: 'solar-right', definitionId: 'solar-panel-standard', kind: 'solar_panel' as const, hp: 100, temperature: 300, deployed: 1 },
      ],
      connections: [
        {
          id: 'connection-8',
          parentId: 'cockpit',
          childId: 'solar-right',
          kind: 'side' as const,
          sideSlot: 'side:-x' as const,
          position: { x: -3.5, y: 0, z: 0 },
          // 旧ローテーション（現在の sideSlotRotation('side:-x') とは異なる）
          rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
        },
      ],
    };
    const restored = deserializeShipAssembly(oldSaved);
    assert.equal(restored.validate().valid, true);
    const edge = restored.graph.find(c => c.id === 'connection-8');
    assert.ok(edge !== undefined);
    const expected = sideMountTransform(
      SHIP_MODULE_CATALOG.get('cockpit-standard')!,
      SHIP_MODULE_CATALOG.get('solar-panel-standard')!,
      'side:-x',
    );
    assert.equal(sameTransform(edge.childTransform, expected), true);
  });

  test('ship assembly: 過去の +Z axial を持つセーブデータも -Z 船尾方向へマイグレーションして復元できる', () => {
    const oldSaved = {
      playerOwned: true,
      modules: [
        { id: 'cockpit', definitionId: 'cockpit-standard', kind: 'cockpit' as const, hp: 100, temperature: 300 },
        { id: 'tank', definitionId: 'tank-3-main', kind: 'tank' as const, hp: 100, temperature: 300, fuelKind: 'main' as const, fuel: 100 },
      ],
      connections: [
        {
          id: 'connection-1',
          parentId: 'cockpit',
          childId: 'tank',
          kind: 'axial' as const,
          position: { x: 0, y: 0, z: 3 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      ],
    };
    const restored = deserializeShipAssembly(oldSaved);
    assert.equal(restored.validate().valid, true);
    const edge = restored.graph.find(c => c.id === 'connection-1');
    assert.ok(edge !== undefined);
    assert.equal(edge.childTransform.position.z, -6);
  });

  test('ship assembly: +Z prepend は前端面を隙間なく接続し headId を更新する', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit'));
    assert.equal(assembly.headId(), 'cockpit');
    assert.equal(assembly.tailId(), 'cockpit');

    assembly.prepend(module('weapon-gatling', 'weapon'));
    assert.equal(assembly.headId(), 'weapon');
    assert.equal(assembly.tailId(), 'cockpit');

    const edge = assembly.graph.find(c => c.childId === 'weapon');
    assert.ok(edge !== undefined);
    assert.equal(edge.kind, 'axial');
    // cockpit 前端 +4.5m と砲本体の後端 -0.5m を接続するため、砲中心は +5m。
    assert.equal(edge.childTransform.position.z, 5.0);
    const weaponTransform = assembly.worldTransformOf('weapon');
    assert.ok(weaponTransform !== null);
    assert.equal(weaponTransform.position.z, 5.0);
    assert.equal(assembly.validate().valid, true);
  });

  test('ship assembly: side slot の rotation は左右線対称であり、受光面法線（local Y）が天頂を向く', () => {
    const rotPlusX = sideSlotRotation('side:+x');
    const rotMinusX = sideSlotRotation('side:-x');

    // local Y (0, 1, 0) を各クォータニオンで回転した世界方向
    const upPlusX = qRotate(rotPlusX, v3(0, 1, 0));
    const upMinusX = qRotate(rotMinusX, v3(0, 1, 0));

    // 両者ともに +Y（天頂）を向くこと
    assert.ok(Math.abs(upPlusX.y - 1.0) < 1e-9);
    assert.ok(Math.abs(upMinusX.y - 1.0) < 1e-9);

    // 外向き展開方向（local +Z）が、それぞれ +X と -X を向くこと
    const fwdPlusX = qRotate(rotPlusX, v3(0, 0, 1));
    const fwdMinusX = qRotate(rotMinusX, v3(0, 0, 1));
    assert.ok(Math.abs(fwdPlusX.x - 1.0) < 1e-9);
    assert.ok(Math.abs(fwdMinusX.x - (-1.0)) < 1e-9);
  });

  test('ship assembly: 戦闘艦プリセットは機首前面に砲口を持つ', () => {
    const assembly = createDefaultCombatPreset();
    const muzzles = new ShipCapabilities(assembly).weaponMuzzles();
    assert.equal(muzzles.length, 1);
    const bow = Math.max(...assembly.modules.map((module) => {
      const transform = assembly.worldTransformOf(module.id)!;
      return transform.position.z + assembly.definition(module.id)!.length / 2;
    }));
    for (const muzzle of muzzles) {
      assert.ok(muzzle.position.z > bow, `muzzle z ${muzzle.position.z} behind bow ${bow}`);
    }
  });

  test('ship assembly: 側面接続された dock/port 同士のドッキングで逆流エッジ (sideReversed) を正しく保持し、合体・保存復元・切り離しができる', () => {
    // 基地側: tank の側面に dock
    const base = new ShipAssembly(SHIP_MODULE_CATALOG, false);
    base.addRoot(module('cockpit-standard', 'base-cockpit'));
    base.append(module('tank-3-main', 'main-tank'));
    base.connectSide(module('dock-standard', 'base-dock'), 'main-tank', 'side:+x');

    // 船側: cockpit の側面に docking_port
    const ship = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    ship.addRoot(module('cockpit-standard', 'ship-cockpit'));
    ship.connectSide(module('docking-port-standard', 'ship-port'), 'ship-cockpit', 'side:-x');
    ship.append(module('tank-3-main', 'ship-tank'));
    ship.append(module('thruster-standard', 'ship-thruster'));

    // 方向1: 船 (guest) が 基地 (host) へドッキング
    {
      const mergedA = base.clone().mergedAtDock(ship.clone(), 'base-dock', 'ship-port', 'guest');
      assert.equal(mergedA.assembly.validate().valid, true);

      // ship-port から ship-cockpit への逆流側面エッジが sideReversed: true かつ sideSlot: 'side:-x'
      const mappedCockpitId = mergedA.moduleIds.get('ship-cockpit')!;
      const mappedPortId = mergedA.moduleIds.get('ship-port')!;
      const reversedEdgeA = mergedA.assembly.graph.find(e => e.childId === mappedCockpitId);
      assert.ok(reversedEdgeA !== undefined);
      assert.equal(reversedEdgeA.parentId, mappedPortId);
      assert.equal(reversedEdgeA.kind, 'side');
      assert.equal(reversedEdgeA.sideReversed, true);
      assert.equal(reversedEdgeA.sideSlot, 'side:-x');

      // セーブ＆ロードの検証
      const serializedA = serializeShipAssembly(mergedA.assembly);
      const restoredA = deserializeShipAssembly(serializedA);
      assert.equal(restoredA.validate().valid, true);
      const restoredEdgeA = restoredA.graph.find(e => e.childId === mappedCockpitId);
      assert.ok(restoredEdgeA !== undefined);
      assert.equal(restoredEdgeA.sideReversed, true);
      assert.equal(restoredEdgeA.sideSlot, 'side:-x');

      // 分離 (splitAt) の検証
      const [retainedA, detachedA] = mergedA.assembly.splitAt(mergedA.connectionId);
      assert.equal(retainedA.validate().valid, true);
      assert.equal(detachedA.validate().valid, true);
      assert.ok(retainedA.module('base-dock') !== null);
      assert.ok(detachedA.module(mappedPortId) !== null);
    }

    // 方向2: 基地 (guest) が 船 (host) へドッキング（基地側 dock から main-tank へ逆流）
    {
      const mergedB = ship.clone().mergedAtDock(base.clone(), 'ship-port', 'base-dock', 'guest_base');
      assert.equal(mergedB.assembly.validate().valid, true);

      // base-dock から main-tank への逆流側面エッジが sideReversed: true かつ sideSlot: 'side:+x'
      const mappedTankId = mergedB.moduleIds.get('main-tank')!;
      const mappedDockId = mergedB.moduleIds.get('base-dock')!;
      const reversedEdgeB = mergedB.assembly.graph.find(e => e.childId === mappedTankId);
      assert.ok(reversedEdgeB !== undefined);
      assert.equal(reversedEdgeB.parentId, mappedDockId);
      assert.equal(reversedEdgeB.kind, 'side');
      assert.equal(reversedEdgeB.sideReversed, true);
      assert.equal(reversedEdgeB.sideSlot, 'side:+x');

      // セーブ＆ロードの検証
      const serializedB = serializeShipAssembly(mergedB.assembly);
      const restoredB = deserializeShipAssembly(serializedB);
      assert.equal(restoredB.validate().valid, true);
      const restoredEdgeB = restoredB.graph.find(e => e.childId === mappedTankId);
      assert.ok(restoredEdgeB !== undefined);
      assert.equal(restoredEdgeB.sideReversed, true);
      assert.equal(restoredEdgeB.sideSlot, 'side:+x');

      // 分離 (splitAt) の検証
      const [retainedB, detachedB] = mergedB.assembly.splitAt(mergedB.connectionId);
      assert.equal(retainedB.validate().valid, true);
      assert.equal(detachedB.validate().valid, true);
      assert.ok(retainedB.module('ship-port') !== null);
      assert.ok(detachedB.module(mappedDockId) !== null);
    }
  });

  test('ship assembly: 軸方向接続は 90° ロールと前後反転の8通りを受け付け、45° は拒否する', () => {
    const parent = SHIP_MODULE_CATALOG.require('tank-6-main');
    const child = SHIP_MODULE_CATALOG.require('tank-3-main');
    for (const parentFace of ['front', 'back'] as const) {
      for (const face of ['front', 'back'] as const) {
        for (const roll of [0, 1, 2, 3] as const) {
          const assembly = new ShipAssembly();
          assembly.addRoot(module('tank-6-main', 'parent'));
          const transform = axialMountTransform(parent, child, parentFace, { roll, face });
          // 幾何: 子は親の端面へ面どうしで接し、取り付ける端は親の側を向く。
          const sign = parentFace === 'front' ? 1 : -1;
          assert.equal(transform.position.x, 0);
          assert.equal(transform.position.y, 0);
          assert.equal(transform.position.z, sign * (parent.length / 2 + child.length / 2));
          const childAxis = qRotate(transform.rotation, LOCAL_FORWARD);
          assert.equal(childAxis.z, face === 'front' ? -sign : sign, `${parentFace}/${face}/${roll}`);
          assembly.addModule(module('tank-3-main', 'child'), 'parent', transform, 'axial');
          assert.equal(assembly.validate().valid, true, `${parentFace}/${face}/${roll}`);
        }
      }
    }
    const bad = new ShipAssembly();
    bad.addRoot(module('tank-6-main', 'parent'));
    bad.addModule(module('tank-3-main', 'child'), 'parent', {
      position: v3(0, 0, -4.5), rotation: qFromAxisAngle(LOCAL_FORWARD, Math.PI / 4),
    }, 'axial');
    assert.equal(bad.validate().valid, false);
  });

  test('ship assembly: 側面接続は標準変換と 90° ロールの合成を受け付け、45° は拒否する', () => {
    const parent = SHIP_MODULE_CATALOG.require('tank-6-main');
    const child = SHIP_MODULE_CATALOG.require('solar-panel-standard');
    for (const roll of [0, 1, 2, 3] as const) {
      const assembly = new ShipAssembly();
      assembly.addRoot(module('tank-6-main', 'parent'));
      const transform = sideMountTransform(parent, child, 'side:+x', roll);
      assembly.addModule(
        module('solar-panel-standard', 'child'), 'parent', transform, 'side', undefined, 'side:+x',
      );
      assert.equal(assembly.validate().valid, true, `roll ${roll}`);
    }
    const bad = new ShipAssembly();
    bad.addRoot(module('tank-6-main', 'parent'));
    const base = sideMountTransform(parent, child, 'side:+x');
    bad.addModule(module('solar-panel-standard', 'child'), 'parent', {
      position: base.position,
      rotation: qMul(base.rotation, qFromAxisAngle(LOCAL_FORWARD, Math.PI / 4)),
    }, 'side', undefined, 'side:+x');
    assert.equal(bad.validate().valid, false);
  });

  test('ship assembly: ロール・取り付け端を変えた接続は直列化と復元で同じ変換に戻る', () => {
    const assembly = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    const parent = SHIP_MODULE_CATALOG.require('tank-6-main');
    const child = SHIP_MODULE_CATALOG.require('tank-3-main');
    const solar = SHIP_MODULE_CATALOG.require('solar-panel-standard');
    assembly.addRoot(module('tank-6-main', 'root'));
    // 親の前端へ後端を向けて、90° ロールして付く。
    assembly.addModule(
      module('tank-3-main', 'child'), 'root',
      axialMountTransform(parent, child, 'front', { roll: 1, face: 'back' }),
      'axial', 'rolled-edge',
    );
    assembly.addModule(
      module('solar-panel-standard', 'solar'), 'root',
      sideMountTransform(parent, solar, 'side:+y', 2),
      'side', 'rolled-side', 'side:+y',
    );
    const saved = serializeShipAssembly(assembly);
    assert.equal(saved.explicitTransforms, true);
    const restored = deserializeShipAssembly(saved);
    assert.equal(restored.validate().valid, true);
    for (const id of ['child', 'solar']) {
      assert.ok(sameTransform(restored.transformOf(id)!, assembly.transformOf(id)!), id);
      const before = assembly.graph.find(edge => edge.childId === id)!;
      const after = restored.graph.find(edge => edge.childId === id)!;
      assert.ok(sameTransform(after.childTransform, before.childTransform), `${id} edge`);
    }
  });

  test('ship assembly: 両プリセットは向きの規則でも検証を通る', () => {
    assert.equal(createDefaultCombatPreset().validate().valid, true);
    assert.equal(createBasePreset().validate().valid, true);
  });

  test('ship assembly: 起点ドックから見た先端部は起点の反対側の部分を切り離す', () => {
    const assembly = createDefaultCombatPreset();
    const piece = assembly.detachPiece('armor', 'docking-port');
    assert.deepEqual([...piece.moduleIds].sort(), ['armor', 'cockpit', 'weapon']);
    assert.deepEqual(
      [...assembly.moduleIds].sort(),
      ['docking-port', 'main-tank', 'main-thruster', 'radiator', 'rcs', 'rcs-tank', 'solar-left', 'solar-right'],
    );
    assert.equal(piece.validate().valid, true);
    assert.equal(assembly.validate().valid, true);
    // 残る側のワールド変換は切り離し前のまま保つ。
    const kept = createDefaultCombatPreset();
    for (const id of assembly.moduleIds) {
      assert.ok(sameTransform(assembly.worldTransformOf(id)!, kept.worldTransformOf(id)!), id);
    }
  });

  test('ship assembly: 切り離した先端部を同じ位置へ接ぎ木すると全変換と識別子が戻る', () => {
    const assembly = createDefaultCombatPreset();
    const worldsBefore = new Map(assembly.moduleIds.map(id => [id, assembly.worldTransformOf(id)!]));
    const edgeIdsBefore = assembly.graph.map(edge => edge.id).sort();
    const seam = assembly.graph.find(edge => edge.parentId === 'armor' && edge.childId === 'main-tank')!;
    const piece = assembly.detachPiece('armor', 'docking-port');
    // 元の接続は armor→main-tank なので、armor を main-tank の子として戻すには逆変換を使う。
    assembly.attachPiece(
      piece, 'main-tank', inverseTransform(seam.childTransform), seam.kind,
      undefined, undefined, seam.id,
    );
    assert.equal(assembly.validate().valid, true);
    assert.equal(piece.size, 0);
    assert.deepEqual(assembly.graph.map(edge => edge.id).sort(), edgeIdsBefore);
    assert.deepEqual([...assembly.moduleIds].sort(), [...worldsBefore.keys()].sort());
    for (const [id, transform] of worldsBefore) {
      assert.ok(sameTransform(assembly.worldTransformOf(id)!, transform), id);
    }
  });

  test('ship assembly: 切り離した先端部は根を組み直しても相互の変換を保つ', () => {
    const assembly = createDefaultCombatPreset();
    const armorWorld = assembly.worldTransformOf('armor')!;
    const worldsBefore = new Map(
      ['armor', 'cockpit', 'weapon'].map(id => [id, assembly.worldTransformOf(id)!]),
    );
    const piece = assembly.detachPiece('armor', 'docking-port');
    // 先端部のワールド系は根(armor)を原点に取る。元の assembly で armor から見た変換と一致する。
    const inv = qInvert(armorWorld.rotation);
    for (const [id, original] of worldsBefore) {
      const expected = {
        position: qRotate(inv, v3(
          original.position.x - armorWorld.position.x,
          original.position.y - armorWorld.position.y,
          original.position.z - armorWorld.position.z,
        )),
        rotation: qMul(inv, original.rotation),
      };
      assert.ok(sameTransform(piece.worldTransformOf(id)!, expected), id);
    }
    // 根は単位変換になる。
    const root = piece.worldTransformOf('armor');
    assert.ok(root !== null);
    assert.deepEqual(root.position, v3());
    assert.deepEqual(root.rotation, { x: 0, y: 0, z: 0, w: 1 });
  });

  test('ship assembly: 複製は新しい識別子と新品状態を持つ', () => {
    const assembly = createDefaultCombatPreset();
    assembly.damage(10, 1, 'cockpit');
    assembly.consumeFuel('main', 50);
    const copy = assembly.copiedAsNew('copy');
    assert.equal(copy.validate().valid, true);
    assert.equal(copy.modules.length, assembly.modules.length);
    for (const instance of copy.modules) {
      assert.ok(instance.id.startsWith('copy:'), instance.id);
      const definition = SHIP_MODULE_CATALOG.require(instance.definitionId);
      assert.equal(instance.hp, definition.maxHp);
      if (instance.kind === 'tank') assert.equal(instance.fuel, definition.abilities.fuelCapacity);
    }
    // 識別子は元と重ならず、接続の向きと変換は写す。
    assert.ok(copy.moduleIds.every(id => !assembly.moduleIds.includes(id)));
    const source = assembly.graph.find(edge => edge.childId === 'armor')!;
    const copied = copy.graph.find(edge => edge.childId === 'copy:armor')!;
    assert.equal(copied.parentId, 'copy:cockpit');
    assert.ok(sameTransform(copied.childTransform, source.childTransform));
  });
}
