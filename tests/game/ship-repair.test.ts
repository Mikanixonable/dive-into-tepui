import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { v3 } from '../../src/math/vec3';
import { ShipAssembly } from '../../src/game/ship/ship-assembly';
import { SHIP_MODULE_CATALOG } from '../../src/game/ship/ship-module-catalog';
import { createShipModuleInstance } from '../../src/game/ship/ship-module-instance';
import { planRepairStep, repairDockedAssembly, repairProgressOf } from '../../src/game/ship/ship-repair';
import { ModularShipConnectionOperations } from '../../src/game/ship/modular-ship-connection-operations';

function module(definitionId: string, id: string) {
  return createShipModuleInstance(SHIP_MODULE_CATALOG.require(definitionId), id);
}

function docked(): ShipAssembly {
  const host = new ShipAssembly(SHIP_MODULE_CATALOG, true);
  host.addRoot(module('cockpit-standard', 'cockpit'));
  host.append(module('dock-standard', 'dock'));
  const guest = new ShipAssembly(SHIP_MODULE_CATALOG, true);
  guest.addRoot(module('docking-port-standard', 'port'));
  guest.append(module('tank-3-main', 'tank'));
  return host.mergedAtDock(guest, 'dock', 'port', 'guest').assembly;
}

// 修理ジョブの読み取り口だけを確かめるための、assembly と使える素材量だけを持つ host。
function connectionOperations(
  assembly: ShipAssembly, availableMaterialKg: number,
): ModularShipConnectionOperations {
  const host = {
    assembly,
    ship: { availableMaterialKg },
  } as unknown as ConstructorParameters<typeof ModularShipConnectionOperations>[0];
  return new ModularShipConnectionOperations(host);
}

export function register(): void {
  test('ship repair: 健全な接続済み dock だけが全 module HP を即時回復する', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 12);
    assembly.setHp('tank', 15);
    const fuelBefore = assembly.module('tank');
    assert.ok(fuelBefore?.kind === 'tank');
    const repaired = repairDockedAssembly(assembly, 'dock');
    assert.ok(repaired > 0);
    for (const module of assembly.modules) {
      const definition = assembly.definition(module.id);
      assert.ok(definition !== null);
      assert.equal(module.hp, definition.maxHp);
    }
    const fuelAfter = assembly.module('tank');
    assert.ok(fuelAfter?.kind === 'tank');
    assert.equal(fuelAfter.fuel, fuelBefore.fuel);
  });

  test('ship repair: 空または全損した dock からは修理しない', () => {
    const empty = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    empty.addRoot(module('cockpit-standard', 'cockpit'));
    empty.addModule(module('dock-standard', 'dock'), 'cockpit', { position: v3(0, 0, 2), rotation: { x: 0, y: 0, z: 0, w: 1 } });
    assert.throws(() => repairDockedAssembly(empty, 'dock'), /not connected/);
    const connected = docked();
    connected.setHp('dock', 0);
    assert.throws(() => repairDockedAssembly(connected, 'dock'), /destroyed/);
  });

  test('ship repair: 修理の1ステップは10 HP/秒の予算で assembly の順に直す', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    assembly.setHp('tank', 30);
    const step = planRepairStep(assembly, 1, 1000);
    assert.deepEqual(step.items, [{ moduleId: 'cockpit', hp: 10 }]);
    assert.equal(step.cost, 3);
    assert.equal(step.complete, false);
  });

  test('ship repair: 1ステップで複数のモジュールを直す', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 95);
    assembly.setHp('tank', 75);
    const step = planRepairStep(assembly, 1, 1000);
    assert.deepEqual(step.items, [
      { moduleId: 'cockpit', hp: 5 },
      { moduleId: 'tank', hp: 5 },
    ]);
    assert.equal(step.cost, 1.5 + 5 * 0.9375);
    assert.equal(step.complete, true);
  });

  test('ship repair: 使える素材が足りなければ修理できるぶんだけ計画する', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    const step = planRepairStep(assembly, 10, 1.5);
    assert.deepEqual(step.items, [{ moduleId: 'cockpit', hp: 5 }]);
    assert.equal(step.cost, 1.5);
    assert.equal(step.complete, false);
  });

  test('ship repair: 予算と素材が足りれば1ステップで直し切る', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 95);
    const step = planRepairStep(assembly, 1, 1000);
    assert.deepEqual(step.items, [{ moduleId: 'cockpit', hp: 5 }]);
    assert.equal(step.cost, 1.5);
    assert.equal(step.complete, true);
  });

  test('ship repair: 素材が無ければ修理は計画されない', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    const step = planRepairStep(assembly, 10, 0);
    assert.deepEqual(step.items, []);
    assert.equal(step.cost, 0);
    assert.equal(step.complete, false);
  });

  test('ship repair: 壊れていなければ修理は完了している', () => {
    const assembly = docked();
    const step = planRepairStep(assembly, 1, 1000);
    assert.deepEqual(step.items, []);
    assert.equal(step.cost, 0);
    assert.equal(step.complete, true);
  });

  test('ship repair: 進捗は残り HP・費用・推定残り時間を返す', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    assembly.setHp('tank', 30);
    // 欠損 50 + 50 HP、費用 50×0.3 + 50×0.9375、時間は 100 HP ÷ 10 HP/秒。
    assert.deepEqual(repairProgressOf(assembly, 1000), {
      missingHp: 100, cost: 61.875, seconds: 10, stalled: false,
    });
  });

  test('ship repair: 進捗は使える素材が無ければ停止中になる', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    assert.equal(repairProgressOf(assembly, 0).stalled, true);
    assert.equal(repairProgressOf(assembly, 1.5).stalled, false);
  });

  test('ship repair: 進捗は壊れていなければ残り 0 で停止しない', () => {
    const assembly = docked();
    assert.deepEqual(repairProgressOf(assembly, 0), {
      missingHp: 0, cost: 0, seconds: 0, stalled: false,
    });
  });

  test('ship repair: 進捗の読み取り口はジョブが無ければ null を返す', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    assert.equal(connectionOperations(assembly, 1000).repairProgress(), null);
  });

  test('ship repair: 進捗の読み取り口はジョブ中の残りと停止を返す', () => {
    const assembly = docked();
    assembly.setHp('cockpit', 50);
    assembly.setHp('tank', 30);
    const operations = connectionOperations(assembly, 1000);
    operations.repairAtDock('dock');
    assert.deepEqual(operations.repairProgress(), {
      missingHp: 100, cost: 61.875, seconds: 10, stalled: false,
    });
    const stalled = connectionOperations(assembly, 0);
    stalled.repairAtDock('dock');
    assert.equal(stalled.repairProgress()?.stalled, true);
  });

  test('ship repair: 進捗の読み取り口は全快の船ではジョブ無しと同じく null を返す', () => {
    const assembly = docked();
    const operations = connectionOperations(assembly, 1000);
    operations.repairAtDock('dock');
    assert.equal(operations.repairProgress(), null);
  });
}
