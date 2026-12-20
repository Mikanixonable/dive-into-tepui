import * as assert from 'node:assert/strict';
import { ShipAssembly } from '../../src/game/ship/ship-assembly';
import { createBasePreset } from '../../src/game/ship/ship-presets';
import { SHIP_MODULE_CATALOG } from '../../src/game/ship/ship-module-catalog';
import { SHIP_MODULE_CATEGORY_BY_KIND } from '../../src/game/ship/ship-module-definition';
import { createShipModuleInstance } from '../../src/game/ship/ship-module-instance';
import {
  constructionTargetId, enumerateConstructionTargets,
} from '../../src/game/ship/ship-construction-rules';
import { deserializeDockedVessels, serializeShipAssembly } from '../../src/game/ship/ship-assembly-serialization';
import { CommandQueue } from '../../src/game/command-queue';
import { CommandCompletion } from '../../src/game/command-queue';
import { ShipConstruction, type ShipConstructionPanelPort } from '../../src/game/ship/ship-construction';
import type { ConstructionFocus } from '../../src/game/ship/ship-construction-candidates';
import { ShipConstructionEdits, type ConstructionShip } from '../../src/game/ship/ship-construction-edits';
import { ConstructionHistory } from '../../src/game/ship/ship-construction-history';
import { ShipCapabilities } from '../../src/game/ship/ship-capabilities';
import { ModularShipMotion } from '../../src/game/ship/modular-ship-motion';
import { kinematicState } from '../../src/physics/kinematic-state';
import { test } from '../harness';
import { Q_IDENTITY, qRotate } from '../../src/math/quat';
import { add, sub, v3 } from '../../src/math/vec3';
import type { Input } from '../../src/input-devices/input';
import type { OverlayManager } from '../../src/hud-kit/overlay-manager';
import type { Notifier } from '../../src/hud-kit/notifier';
import type { DisplayWindowController } from '../../src/game/display-window-controller';
import type { ModularShip } from '../../src/game/ship/modular-ship';
import type { RunEventSink } from '../../src/game/run-events';
import type { ModuleOrientation } from '../../src/game/ship/ship-assembly-transform';
import type { AxialFace } from '../../src/game/ship/ship-assembly-transform';
import type { TankInstance } from '../../src/game/ship/ship-module-instance';
import type { SideSlot } from '../../src/game/ship/ship-assembly-types';
import type { ShipBlueprint, ShipBlueprintShelf } from '../../src/game/ship/ship-blueprint';
import type { ShipConstructionPanelModel } from '../../src/game/ship/ship-construction-types';

const ORIENTATION: ModuleOrientation = { roll: 0, face: 'back' };

// 船体構成と運動を実部品で組み、構造編集後の物性を更新する。
class ConstructionTestShip implements ConstructionShip {
  public readonly name = '試験船';
  public readonly assembly = createBasePreset();
  public readonly capabilities = new ShipCapabilities(this.assembly);
  public readonly motion = new ModularShipMotion(
    this.assembly, kinematicState<'eci'>(0, v3(100, 200, 300), v3()),
    { q: Q_IDENTITY, w: v3(), inertia: v3(1, 1, 1) },
  );
  // 支払いに使える素材量。試験では既定で制限なし。支払い可否を確かめる試験だけ書き換える。
  public availableMaterialKg = Number.POSITIVE_INFINITY;

  // 質量特性と操作基準を編集済み船体へ合わせる。
  public synchronizeAssemblyState(): void {
    this.motion.synchronizeAssembly();
    this.capabilities.reconcileOperatingCockpit();
  }

  // 支払い。availableMaterialKg から引き、実際に支払えた量を返す。
  public spendMaterial(amount: number): number {
    const spent = Math.min(this.availableMaterialKg, Math.max(0, amount));
    this.availableMaterialKg -= spent;
    return spent;
  }
}

// 起点ドックから見て前端側の空いている面の取り付け先を探す。
function axialFaceTarget(assembly: ShipAssembly, anchorId: string, parentId: string, face: AxialFace) {
  return enumerateConstructionTargets(assembly, anchorId).find(
    info => info.target.kind === 'axial-face' && info.target.parentId === parentId && info.target.face === face,
  );
}

// 建造セッションを偽の装置へ繋いで作る。パネルへ同期した直近の model を返す口を添える。
function createConstruction(
  ship: ConstructionTestShip, queue: CommandQueue, blueprints: ShipBlueprintShelf,
  options: {
    freeConstruction?: boolean;
    onAssemblyTime?: (seconds: number) => void;
  } = {},
) {
  let lastModel: ShipConstructionPanelModel | null = null;
  const construction = new ShipConstruction(
    {} as unknown as Input,
    queue,
    {
      element: { contains: () => false },
      bindCallbacks: () => {},
      selectCatalogCategory: () => {},
      sync: (model: ShipConstructionPanelModel) => { lastModel = model; },
    } as unknown as ShipConstructionPanelPort,
    { openMode: () => {}, close: () => {}, isInputGated: () => false } as unknown as OverlayManager,
    { current: { forceCurrent: false }, setForceCurrent: () => {} } as unknown as DisplayWindowController,
    { hint: () => {} } as unknown as Notifier,
    { open: () => {}, close: () => {} },
    blueprints,
    { record: () => {} } as unknown as RunEventSink,
    null,
    options.freeConstruction ?? false,
    options.onAssemblyTime ?? null,
  );
  // 同期された直近の model を読む口を添えて返す。
  return { construction, lastModel: () => lastModel };
}

// 指定した側面スロットの取り付け先を、建造が列挙する候補の中から探す。
function sideSlotTarget(construction: ShipConstruction, parentId: string, slot: SideSlot) {
  return construction.targets().find(
    info => info.target.kind === 'side-slot' && info.target.parentId === parentId
      && info.target.slot === slot,
  );
}

// ShipConstruction のセッションと各操作のテストを登録する。
export function register(): void {
  test('ship construction: catalog definitions expose presentation metadata', () => {
    assert.equal(SHIP_MODULE_CATALOG.require('cockpit-standard').name, 'コックピット');
    assert.equal(SHIP_MODULE_CATALOG.require('tank-6-main').category, 'fuel');
    assert.equal(SHIP_MODULE_CATALOG.require('weapon-gatling').category, 'combat');
  });

  test('ship construction: catalog definitions carry the category of their kind', () => {
    for (const definition of SHIP_MODULE_CATALOG.all()) {
      assert.equal(definition.category, SHIP_MODULE_CATEGORY_BY_KIND[definition.kind], definition.id);
    }
  });

  test('ship construction: 保存された docking identity は全 edge と一対一である', () => {
    const host = createBasePreset();
    const guest = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    guest.addRoot(createShipModuleInstance(
      SHIP_MODULE_CATALOG.require('docking-port-standard'), 'port',
    ));
    const merged = host.mergedAtDock(guest, 'dock-left', 'port', 'guest');
    assert.deepEqual(deserializeDockedVessels([{
      connectionId: merged.connectionId, id: 'guest-ship', name: 'guest',
    }], merged.assembly), [{
      connectionId: merged.connectionId, id: 'guest-ship', name: 'guest',
    }]);
    assert.throws(() => deserializeDockedVessels([], merged.assembly), /do not match docking connections/);
  });

  test('ship construction: 寄せた備蓄の持ち主は docking identity と一緒に保存される', () => {
    const host = createBasePreset();
    const guest = new ShipAssembly(SHIP_MODULE_CATALOG, true);
    guest.addRoot(createShipModuleInstance(
      SHIP_MODULE_CATALOG.require('docking-port-standard'), 'port',
    ));
    const merged = host.mergedAtDock(guest, 'dock-left', 'port', 'guest');
    assert.deepEqual(deserializeDockedVessels([{
      connectionId: merged.connectionId, id: 'guest-ship', name: 'guest',
      stockpileOwnerId: 'moon-depot-base',
    }], merged.assembly), [{
      connectionId: merged.connectionId, id: 'guest-ship', name: 'guest',
      stockpileOwnerId: 'moon-depot-base',
    }]);
    // 持ち主が文字列でなければ、記録から外して読む。
    assert.deepEqual(deserializeDockedVessels([{
      connectionId: merged.connectionId, id: 'guest-ship', name: 'guest',
      stockpileOwnerId: 42 as unknown as string,
    }], merged.assembly), [{
      connectionId: merged.connectionId, id: 'guest-ship', name: 'guest',
    }]);
  });

  // (a) 撤去は先端部ごと消え、起点側は残る
  test('ship construction: 撤去は先端部ごと消え、起点側の船体は残る', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');

    edits.remove('rcs-tank');

    for (const id of ['rcs-tank', 'radiator-left', 'radiator-right']) {
      assert.equal(ship.assembly.module(id), null, `${id} が残っている`);
    }
    for (const id of ['dock-left', 'main-tank', 'cockpit', 'solar-left', 'solar-right', 'dock-right']) {
      assert.ok(ship.assembly.module(id) !== null, `${id} が消えた`);
    }
    assert.equal(ship.motion.mass, ship.assembly.totalMass);
    ship.assembly.assertValid();
  });

  // (b) 付け替えで識別子・HP・燃料が保たれる
  test('ship construction: 付け替えは識別子と HP と燃料を保つ', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const tank = ship.assembly.module('rcs-tank') as TankInstance;
    ship.assembly.setHp('rcs-tank', tank.hp - 1);
    const fuelBefore = tank.fuel - ship.assembly.consumeFuel('rcs', 20);

    const target = axialFaceTarget(ship.assembly, 'dock-left', 'cockpit', 'front');
    assert.ok(target !== undefined);
    edits.move('rcs-tank', target.target, ORIENTATION);

    const moved = ship.assembly.module('rcs-tank') as TankInstance;
    assert.ok(moved !== null);
    assert.equal(moved.id, 'rcs-tank');
    assert.equal(moved.fuel, fuelBefore);
    assert.equal(moved.hp, ship.assembly.definition('rcs-tank')!.maxHp - 1);
    // 先端部の残りの識別子も保つ。
    assert.ok(ship.assembly.module('radiator-left') !== null);
    assert.ok(ship.assembly.module('radiator-right') !== null);
    assert.equal(
      ship.assembly.graph.find(edge => edge.childId === 'rcs-tank')?.parentId, 'cockpit',
    );
    ship.assembly.assertValid();
  });

  // (c) 割り込みで後ろ側が割り込んだモジュールの反対端へ付き、並びがその長さだけずれる
  test('ship construction: 継ぎ目への割り込みは後ろ側を割り込んだ部品の反対端へ付き直す', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const joint = ship.assembly.graph.find(
      edge => edge.parentId === 'cockpit' && edge.childId === 'main-tank',
    );
    assert.ok(joint !== undefined);
    const jointTarget = enumerateConstructionTargets(ship.assembly, 'dock-left')
      .find(info => info.target.kind === 'joint' && info.target.connectionId === joint.id);
    assert.ok(jointTarget !== undefined);
    const before = ship.assembly.worldTransformOf('cockpit')!.position;
    const insertedLength = SHIP_MODULE_CATALOG.require('tank-3-main').length;

    edits.insert('tank-3-main', joint.id, ORIENTATION, 'inserted-tank');

    // 割り込んだモジュールは anchor 側(main-tank)へ付き、後ろ側(cockpit)は反対端へ付き直る。
    assert.equal(
      ship.assembly.graph.find(edge => edge.childId === 'inserted-tank')?.parentId, 'main-tank',
    );
    const reattached = ship.assembly.graph.find(
      edge => edge.parentId === 'inserted-tank' && edge.childId === 'cockpit',
    );
    assert.ok(reattached !== undefined);
    assert.equal(reattached.id, joint.id);
    const after = ship.assembly.worldTransformOf('cockpit')!.position;
    assert.ok(Math.abs(after.z - before.z - insertedLength) < 1e-9);
    ship.assembly.assertValid();
  });

  // (d) replaceAssembly で写しの時点へ戻る
  test('ship construction: replaceAssembly は船体を写しの時点へ戻す', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const start = serializeShipAssembly(ship.assembly);
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'dock-left', 'front');
    assert.ok(target !== undefined);
    edits.place(
      { kind: 'catalog', definitionId: 'tank-3-main' }, target.target, ORIENTATION, 1, ['placed-1'],
    );
    assert.ok(ship.assembly.module('placed-1') !== null);

    edits.replaceAssembly(start);

    assert.equal(ship.assembly.module('placed-1'), null);
    assert.ok(ship.assembly.module('dock-left') !== null);
    assert.equal(ship.motion.mass, ship.assembly.totalMass);
    ship.assembly.assertValid();
  });

  test('ship construction: 後から載せた機関砲は弾薬を持たずに載る', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'dock-left', 'front');
    assert.ok(target !== undefined);
    edits.place(
      { kind: 'catalog', definitionId: 'weapon-gatling' }, target.target, ORIENTATION, 1, ['built-gun'],
    );
    const gun = ship.assembly.module('built-gun');
    assert.ok(gun?.kind === 'weapon');
    assert.equal(gun.rounds, 0);
    assert.equal(gun.mags, 0);
  });

  // (e) 起点ドックを動かす・消す命令は失敗する
  test('ship construction: 起点ドックの撤去・付け替え・回転は失敗する', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const target = { kind: 'axial-face' as const, parentId: 'cockpit', face: 'front' as const };

    assert.throws(() => edits.remove('dock-left'), /起点のドック/);
    assert.throws(() => edits.move('dock-left', target, ORIENTATION), /起点のドック/);
    assert.throws(() => edits.reorient('dock-left', ORIENTATION), /起点のドック/);
    ship.assembly.assertValid();
  });

  test('ship construction: 命令を順に適用し、構成と物性を同時に更新する', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const queue = new CommandQueue();
    const first = new CommandCompletion();
    const second = new CommandCompletion();
    const dockFront = axialFaceTarget(ship.assembly, 'dock-left', 'dock-left', 'front');
    assert.ok(dockFront !== undefined);
    queue.submitWithCompletion(
      () => edits.place(
        { kind: 'catalog', definitionId: 'tank-3-main' }, dockFront.target, ORIENTATION, 1, ['branch-tank'],
      ), first,
    );
    assert.equal(ship.assembly.module('branch-tank'), null);

    queue.applyAll();
    assert.equal(first.state.kind, 'succeeded');
    // ドックの前端への配置は建造接続になる。
    assert.equal(
      ship.assembly.graph.find(edge => edge.childId === 'branch-tank')?.kind, 'construction',
    );
    assert.equal(ship.motion.mass, ship.assembly.totalMass);

    const branchFront = axialFaceTarget(ship.assembly, 'dock-left', 'branch-tank', 'front');
    assert.ok(branchFront !== undefined);
    queue.submitWithCompletion(
      () => edits.place(
        { kind: 'catalog', definitionId: 'tank-3-main' }, branchFront.target, ORIENTATION, 1, ['branch-tank-2'],
      ), second,
    );
    queue.applyAll();
    assert.equal(second.state.kind, 'succeeded');
    assert.equal(
      ship.assembly.graph.find(edge => edge.childId === 'branch-tank-2')?.parentId, 'branch-tank',
    );
    ship.assembly.assertValid();
  });

  test('ship construction: 適用前に取り付け先が消えた配置命令は構成を変更しない', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'rcs-tank', 'back');
    assert.ok(target !== undefined);
    const queue = new CommandQueue();
    const completion = new CommandCompletion();
    queue.submitWithCompletion(
      () => edits.place(
        { kind: 'catalog', definitionId: 'tank-3-main' }, target.target, ORIENTATION, 1, ['extra-tank'],
      ), completion,
    );
    // 適用前に取り付け先の親ごと撤去する。
    edits.remove('rcs-tank');
    const originalIds = ship.assembly.moduleIds;
    queue.applyAll();
    assert.equal(completion.state.kind, 'failed');
    assert.deepEqual(ship.assembly.moduleIds, originalIds);
    ship.assembly.assertValid();
  });

  test('ship construction: 破壊済みドックへの編集を適用時に拒否する', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'dock-left', 'front');
    assert.ok(target !== undefined);
    const queue = new CommandQueue();
    const completion = new CommandCompletion();
    queue.submitWithCompletion(
      () => edits.place(
        { kind: 'catalog', definitionId: 'tank-3-main' }, target.target, ORIENTATION, 1, ['branch-tank'],
      ), completion,
    );
    ship.assembly.setHp('dock-left', 0);
    queue.applyAll();
    assert.equal(completion.state.kind, 'failed');
    assert.equal(ship.assembly.module('branch-tank'), null);
    ship.assembly.assertValid();
  });

  test('ship construction: 配置済みモジュールを接続軸まわりへ回しても接続は保つ', () => {
    const ship = new ConstructionTestShip();
    const edits = new ShipConstructionEdits(ship, 'dock-left');
    // solar-left は cockpit の側面接続。回すとロールだけが変わる。
    edits.reorient('solar-left', { roll: 1, face: 'back' });
    ship.assembly.assertValid();
    const edge = ship.assembly.graph.find(candidate => candidate.childId === 'solar-left');
    assert.equal(edge?.kind, 'side');
    const rotated = ship.assembly.worldTransformOf('solar-left');
    assert.ok(rotated !== null);
  });

  // 回転リングのドラッグを離したときのまとめ回し。複数段でも 1 命令 = 1 履歴エントリ。
  test('ship construction: 複数段の回転は1つの操作として履歴へ載る', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction, lastModel } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.select('solar-left');
    const namesBefore = lastModel()?.history.names.length ?? 0;
    const before = ship.assembly.worldTransformOf('solar-left')!.rotation;

    construction.rotateSteps(2);
    queue.applyAll();
    construction.sync();

    const names = lastModel()?.history.names ?? [];
    assert.equal(names.length, namesBefore + 1);
    assert.ok(names[names.length - 1]?.includes('回転'));
    assert.equal(construction.lastOperation?.kind, 'rotate');
    // 2 段 = 180°。回転前後のクォータニオンは 4 次元内積でほぼ直交する。
    const after = ship.assembly.worldTransformOf('solar-left')!.rotation;
    const dot4 = Math.abs(
      before.x * after.x + before.y * after.y + before.z * after.z + before.w * after.w,
    );
    assert.ok(dot4 < 0.5, `2 段回っていない(dot4=${dot4})`);
    ship.assembly.assertValid();
  });

  test('ship construction: 素材でまかなえない配置は置けない', () => {
    const ship = new ConstructionTestShip();
    ship.availableMaterialKg = 4;
    const queue = new CommandQueue();
    const { construction, lastModel } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    const slot = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(slot !== undefined);
    construction.setPointedTarget(constructionTargetId(slot.target));
    // 候補一覧でも置けない候補として示す。
    const listed = lastModel()?.targets.find(entry => entry.id === constructionTargetId(slot.target));
    assert.equal(listed?.valid, false);
    assert.equal(listed?.reason, '素材が足りません');
    construction.placeAt();
    assert.equal(construction.lastDenied?.reason, '素材が足りません');
    queue.applyAll();
    construction.sync();
    assert.equal(ship.assembly.module('construction-1'), null);
    // 素材が足りれば置ける。
    ship.availableMaterialKg = 100;
    construction.placeAt();
    queue.applyAll();
    construction.sync();
    assert.ok(ship.assembly.module('construction-1') !== null);
    assert.deepEqual(lastModel()?.estimate, { cost: 5, seconds: 0.5, available: 100 });
    ship.assembly.assertValid();
  });

  test('ship construction: 適用時点で予算を超えた配置は失敗する', () => {
    const ship = new ConstructionTestShip();
    ship.availableMaterialKg = 7;
    const queue = new CommandQueue();
    const { construction } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    const first = sideSlotTarget(construction, 'main-tank', 'side:+y');
    const second = sideSlotTarget(construction, 'main-tank', 'side:-y');
    assert.ok(first !== undefined && second !== undefined);
    construction.setPointedTarget(constructionTargetId(first.target));
    construction.placeAt();
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    construction.setPointedTarget(constructionTargetId(second.target));
    construction.placeAt();
    queue.applyAll();
    construction.sync();
    assert.ok(ship.assembly.module('construction-1') !== null);
    assert.equal(ship.assembly.module('construction-2'), null);
    assert.equal(construction.lastDenied?.reason, '素材が足りません');
    ship.assembly.assertValid();
  });

  test('ship construction: 建造を閉じると建造費を支払い組立時間を渡す', () => {
    const ship = new ConstructionTestShip();
    ship.availableMaterialKg = 100;
    const queue = new CommandQueue();
    const assemblySeconds: number[] = [];
    const { construction } = createConstruction(ship, queue, { blueprints: [] }, {
      onAssemblyTime: (seconds) => { assemblySeconds.push(seconds); },
    });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    const slot = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(slot !== undefined);
    construction.setPointedTarget(constructionTargetId(slot.target));
    construction.placeAt();
    queue.applyAll();
    construction.sync();
    assert.ok(ship.assembly.module('construction-1') !== null);

    construction.close();
    // 支払いは列へ積まれるので、適用してから減る。
    assert.equal(ship.availableMaterialKg, 100);
    queue.applyAll();
    assert.equal(ship.availableMaterialKg, 95);
    assert.deepEqual(assemblySeconds, [0.5]);
  });

  test('ship construction: 新しく加わったモジュールが無ければ閉じても支払わない', () => {
    const ship = new ConstructionTestShip();
    ship.availableMaterialKg = 100;
    const queue = new CommandQueue();
    const assemblySeconds: number[] = [];
    const { construction } = createConstruction(ship, queue, { blueprints: [] }, {
      onAssemblyTime: (seconds) => { assemblySeconds.push(seconds); },
    });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.close();
    queue.applyAll();
    assert.equal(ship.availableMaterialKg, 100);
    assert.deepEqual(assemblySeconds, []);
  });

  test('ship construction: 無料なら閉じても支払わず組立時間も渡さない', () => {
    const ship = new ConstructionTestShip();
    ship.availableMaterialKg = 100;
    const queue = new CommandQueue();
    const assemblySeconds: number[] = [];
    const { construction } = createConstruction(ship, queue, { blueprints: [] }, {
      freeConstruction: true,
      onAssemblyTime: (seconds) => { assemblySeconds.push(seconds); },
    });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    const slot = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(slot !== undefined);
    construction.setPointedTarget(constructionTargetId(slot.target));
    construction.placeAt();
    queue.applyAll();
    construction.sync();
    assert.ok(ship.assembly.module('construction-1') !== null);
    construction.close();
    queue.applyAll();
    assert.equal(ship.availableMaterialKg, 100);
    assert.deepEqual(assemblySeconds, []);
  });

  test('ship construction: ランを畳む終了では建造費を支払わない', () => {
    const ship = new ConstructionTestShip();
    ship.availableMaterialKg = 100;
    const queue = new CommandQueue();
    const assemblySeconds: number[] = [];
    const { construction } = createConstruction(ship, queue, { blueprints: [] }, {
      onAssemblyTime: (seconds) => { assemblySeconds.push(seconds); },
    });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    const slot = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(slot !== undefined);
    construction.setPointedTarget(constructionTargetId(slot.target));
    construction.placeAt();
    queue.applyAll();
    construction.sync();
    construction.dispose();
    queue.applyAll();
    assert.equal(ship.availableMaterialKg, 100);
    assert.deepEqual(assemblySeconds, []);
  });

  test('ship construction history: 上限を超えたら開始時を残して古い順に捨てる', () => {
    const start = serializeShipAssembly(createBasePreset());
    const history = new ConstructionHistory(start);
    for (let index = 0; index < ConstructionHistory.LIMIT + 10; index++) {
      history.record(`操作${index}`, start);
    }
    assert.equal(history.entriesView.length, ConstructionHistory.LIMIT);
    assert.equal(history.entriesView[0]?.name, '建造を開始');
    assert.equal(history.entriesView[0]?.assembly, start);
    assert.equal(history.position, ConstructionHistory.LIMIT - 1);
    // 開始時の次から古い順に捨てるので、残る最古の操作は 11 件捨てたあとのもの。
    assert.equal(history.entriesView[1]?.name, `操作${11}`);
  });

  test('ship construction history: 取り消しのあと新しい操作を積むとやり直し分は消える', () => {
    const start = serializeShipAssembly(createBasePreset());
    const history = new ConstructionHistory(start);
    const after = serializeShipAssembly(createBasePreset());
    history.record('a', after);
    history.record('b', after);
    assert.equal(history.position, 2);

    history.moveTo(1);
    assert.equal(history.target(0), start);
    assert.equal(history.canRedo, true);

    history.record('c', after);
    assert.equal(history.canRedo, false);
    assert.equal(history.canUndo, true);
    assert.deepEqual(history.names, ['建造を開始', 'a', 'c']);
  });

  test('ship construction: 視点寄せは選択中のモジュールへ、無ければ船体全体へ寄せる', () => {
    const ship = new ConstructionTestShip();
    const focuses: { ship: ModularShip; target: ConstructionFocus | null }[] = [];
    const construction = new ShipConstruction(
      {} as unknown as Input,
      new CommandQueue(),
      {
        element: { contains: () => false },
        bindCallbacks: () => {},
        selectCatalogCategory: () => {},
        sync: () => {},
      } as unknown as ShipConstructionPanelPort,
      { openMode: () => {}, close: () => {}, isInputGated: () => false } as unknown as OverlayManager,
      { current: { forceCurrent: false }, setForceCurrent: () => {} } as unknown as DisplayWindowController,
      { hint: () => {} } as unknown as Notifier,
      { open: () => {}, close: () => {} },
      { blueprints: [] },
      { record: () => {} } as unknown as RunEventSink,
      (s, target) => { focuses.push({ ship: s, target }); },
    );
    construction.start(ship as unknown as ModularShip, 'dock-left');

    // 建造開始時と選択なしの視点寄せは、船体全体へ寄せる(target は null)。
    assert.equal(focuses.length, 1);
    assert.equal(focuses[0]!.ship as unknown, ship);
    assert.equal(focuses[0]!.target, null);
    construction.focus();
    assert.equal(focuses.length, 2);
    assert.equal(focuses[1]!.target, null);

    // 選択中はそのモジュールの ECI 位置と外接半径が渡る。
    construction.select('cockpit');
    construction.focus();
    const target = focuses[2]?.target;
    assert.ok(target !== null && target !== undefined);
    const { motion } = ship;
    const root = sub(motion.state.r, qRotate(motion.att.q, motion.centerOffset));
    const expected = add(
      root, qRotate(motion.att.q, ship.assembly.worldTransformOf('cockpit')!.position),
    );
    assert.ok(Math.abs(target.position.x - expected.x) < 1e-9);
    assert.ok(Math.abs(target.position.y - expected.y) < 1e-9);
    assert.ok(Math.abs(target.position.z - expected.z) < 1e-9);
    const definition = ship.assembly.definition('cockpit')!;
    assert.ok(Math.abs(target.radius - Math.hypot(definition.length, definition.diameter) / 2) < 1e-9);
  });

  test('ship construction history: 戻す先の写しを返すだけで位置は確定を待つ', () => {
    const start = serializeShipAssembly(createBasePreset());
    const history = new ConstructionHistory(start);
    const after = serializeShipAssembly(createBasePreset());
    history.record('a', after);
    assert.equal(history.target(0), start);
    assert.equal(history.target(9), null);
    // target は位置を動かさない。
    assert.equal(history.position, 1);
    history.moveTo(0);
    assert.equal(history.position, 0);
    history.moveTo(99);
    assert.equal(history.position, 0);
  });

  test('ship construction: カタログの手持ちは置くと手が空になり選択も残らない', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.select('solar-left');
    construction.hold({ kind: 'catalog', definitionId: 'tank-3-main' });
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'dock-left', 'front');
    assert.ok(target !== undefined);

    construction.placeAt(constructionTargetId(target.target));

    assert.equal(construction.held, null);
    assert.equal(construction.selectedModuleId, null);
    // 命令は適用へ進み、置いたモジュールが船体へ出る。
    queue.applyAll();
    construction.sync();
    assert.equal(construction.lastOperation?.kind, 'place');
    assert.equal(construction.lastDenied, null);
  });

  test('ship construction: 複製した手持ちは置くと手が空になり選択も残らない', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.select('solar-left');
    construction.duplicateSelected();
    assert.equal(construction.held?.kind, 'copy');
    const target = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(target !== undefined);

    construction.placeAt(constructionTargetId(target.target));

    assert.equal(construction.held, null);
    assert.equal(construction.selectedModuleId, null);
    queue.applyAll();
    construction.sync();
    assert.equal(construction.lastOperation?.kind, 'place');
    assert.equal(construction.lastDenied, null);
  });

  test('ship construction: 設計図の手持ちは置くと手が空になり選択も残らない', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const piece = ship.assembly.clone().detachPiece('solar-left', 'dock-left');
    const blueprint: ShipBlueprint = {
      id: 'bp-panel', name: 'パネル', createdAtReal: 0, piece: serializeShipAssembly(piece),
    };
    const { construction, lastModel } = createConstruction(
      ship, queue, { blueprints: [blueprint] },
    );
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.select('main-tank');
    construction.holdBlueprint('bp-panel');
    assert.equal(construction.held?.kind, 'copy');
    const target = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(target !== undefined);

    construction.placeAt(constructionTargetId(target.target));

    assert.equal(construction.held, null);
    assert.equal(construction.selectedModuleId, null);
    queue.applyAll();
    construction.sync();
    assert.equal(construction.lastOperation?.kind, 'place');
    // 手に持っていた設計図の印も消える。
    assert.equal(lastModel()?.blueprints[0]?.held, false);
  });

  test('ship construction: 置けない取り付け先を指定しても手持ちは残る', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    // 太陽電池は側面にだけ取り付けられるので、軸方向の面へは置けない。
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'dock-left', 'front');
    assert.ok(target !== undefined);

    construction.placeAt(constructionTargetId(target.target));

    assert.equal(construction.held?.kind, 'catalog');
    assert.equal(construction.lastDenied !== null, true);
  });

  test('ship construction: 対称数は置いたあとも持ち越す', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction, lastModel } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.hold({ kind: 'catalog', definitionId: 'solar-panel-standard' });
    construction.cycleSymmetry();
    const target = sideSlotTarget(construction, 'main-tank', 'side:+y');
    assert.ok(target !== undefined);
    const sizeBefore = ship.assembly.size;

    construction.placeAt(constructionTargetId(target.target));
    queue.applyAll();

    // 対称2の配置なので、指した +y と対向する -y の2か所へ置かれる。
    assert.equal(ship.assembly.size, sizeBefore + 2);
    construction.sync();
    assert.equal(construction.held, null);
    // 対称数は手持ちと別の状態なので、次に持ったときも変わっていない。
    construction.hold({ kind: 'catalog', definitionId: 'tank-3-main' });
    assert.equal(lastModel()?.held?.symmetry, 2);
  });

  test('ship construction: 付け替えるは選択中の先端部を手持ちにし、置くと付け替わって手が空になる', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');
    construction.select('rcs-tank');

    construction.holdSelectedPiece();

    assert.deepEqual(construction.held, { kind: 'piece', moduleId: 'rcs-tank' });
    const target = axialFaceTarget(ship.assembly, 'dock-left', 'cockpit', 'front');
    assert.ok(target !== undefined);
    construction.placeAt(constructionTargetId(target.target));
    assert.equal(construction.held, null);

    queue.applyAll();
    construction.sync();
    assert.equal(construction.lastOperation?.kind, 'place');
    assert.equal(construction.lastDenied, null);
    // 先端部ごと cockpit の前端へ付け替わり、識別子は保つ。
    assert.equal(
      ship.assembly.graph.find(edge => edge.childId === 'rcs-tank')?.parentId, 'cockpit',
    );
    assert.ok(ship.assembly.module('radiator-left') !== null);
    ship.assembly.assertValid();
  });

  test('ship construction: 選択が無い付け替えは拒否して手持ちを変えない', () => {
    const ship = new ConstructionTestShip();
    const queue = new CommandQueue();
    const { construction } = createConstruction(ship, queue, { blueprints: [] });
    construction.start(ship as unknown as ModularShip, 'dock-left');

    construction.holdSelectedPiece();
    assert.equal(construction.held, null);
    assert.equal(construction.lastDenied !== null, true);
  });
}
