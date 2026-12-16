// サルベージ経済の価格・修理費・建造の見積もりの回帰テスト。SPEC GAME.md §8.3。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { SHIP_MODULE_CATALOG } from '../../src/game/ship/ship-module-catalog';
import { ShipAssembly } from '../../src/game/ship/ship-assembly';
import { createShipModuleInstance } from '../../src/game/ship/ship-module-instance';
import {
  constructionEstimate, moduleMaterialPrice, repairMaterialCostPerHp,
} from '../../src/game/ship/ship-material-pricing';

// 既定カタログから試験用の module instance を組む省略形。
function module(definitionId: string, id: string) {
  return createShipModuleInstance(SHIP_MODULE_CATALOG.require(definitionId), id);
}

export function register(): void {
  test('素材の価格: モジュール価格は乾燥質量 × 1 素材/kg', () => {
    assert.equal(moduleMaterialPrice(SHIP_MODULE_CATALOG.require('cockpit-standard')), 100);
    assert.equal(moduleMaterialPrice(SHIP_MODULE_CATALOG.require('tank-3-main')), 250);
    assert.equal(moduleMaterialPrice(SHIP_MODULE_CATALOG.require('solar-panel-standard')), 5);
  });

  test('素材の価格: HP 1 あたりの修理費は価格 × 0.3 ÷ 最大 HP', () => {
    const cockpit = SHIP_MODULE_CATALOG.require('cockpit-standard');
    assert.equal(repairMaterialCostPerHp(cockpit), 100 * 0.3 / 100);
    const tank = SHIP_MODULE_CATALOG.require('tank-3-main');
    assert.equal(repairMaterialCostPerHp(tank), 250 * 0.3 / 80);
  });

  test('素材の価格: 建造の見積もりは開始時に無かったモジュールだけを数える', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit'));
    assembly.append(module('tank-3-main', 'tank'));
    assembly.connectSide(module('solar-panel-standard', 'solar'), 'cockpit', 'side:+x');

    const estimate = constructionEstimate(assembly, new Set(['cockpit', 'tank']));
    assert.equal(estimate.cost, 5);
    assert.equal(estimate.dryMass, 5);
    assert.equal(estimate.seconds, 0.5);
  });

  test('素材の価格: 建造の見積もりは開始時の集合が空なら全部を数える', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit'));
    assembly.append(module('tank-3-main', 'tank'));
    assembly.connectSide(module('solar-panel-standard', 'solar'), 'cockpit', 'side:+x');

    const estimate = constructionEstimate(assembly, new Set());
    assert.equal(estimate.cost, 355);
    assert.equal(estimate.dryMass, 355);
    assert.equal(estimate.seconds, 35.5);
  });

  test('素材の価格: 建造の見積もりは撤去した新規モジュールを数えない', () => {
    const assembly = new ShipAssembly();
    assembly.addRoot(module('cockpit-standard', 'cockpit'));
    assembly.append(module('tank-3-main', 'tank'));
    assembly.connectSide(module('solar-panel-standard', 'solar'), 'cockpit', 'side:+x');
    assembly.connectSide(module('radiator-standard', 'radiator'), 'cockpit', 'side:-x');
    assembly.removeModule('radiator');

    const estimate = constructionEstimate(assembly, new Set(['cockpit', 'tank']));
    assert.equal(estimate.cost, 5);
    assert.equal(estimate.dryMass, 5);
    assert.equal(estimate.seconds, 0.5);
  });
}
