// 物体窓の操作が mapKind の種別判定で対象を絞ることを固定する。
import * as assert from 'node:assert/strict';
import type { DynamicEntity } from '../../src/game/dynamic/entity/dynamic-entity';
import type { Controllable } from '../../src/game/dynamic/entity/controllable';
import type { ControlSelection } from '../../src/game/control-selection';
import type { EntityRoster } from '../../src/game/dynamic/entity-registry';
import type { PresentationModuleWindows } from '../../src/game/presentation-ports';
import type { InspectedObject } from '../../src/game/pickable/inspected-object';
import type { PropertyWindowOpener } from '../../src/game/pickable/property-window-opener';
import { ObjectWindowActions } from '../../src/game/pickable/object-window-actions';
import { test } from '../harness';

// 操縦中の艦の面だけを持つ偽の個体。mapKind が艦/敵のどちらであるかだけが判定に効く。
function fakeShip(mapKind: 'player' | 'base' | 'enemy'): Controllable {
  return {
    id: 'ship-1',
    mapKind,
    assembly: {
      modules: [
        { id: 'cockpit-1', kind: 'cockpit', hp: 10, definitionId: 'cockpit' },
        { id: 'tank-1', kind: 'tank', hp: 5, definitionId: 'tank-unknown' },
      ],
      definition: (moduleId: string) => (moduleId === 'cockpit-1' ? { name: '操縦席' } : null),
    },
  } as unknown as Controllable;
}

// 名簿に載る偽の敵。窓の対象へ写すための objectPickable だけを持つ。
function fakeEnemy(id: string): DynamicEntity {
  return {
    id,
    mapKind: 'enemy',
    objectPickable: { id, name: id },
  } as unknown as DynamicEntity;
}

function actionsWith(
  controlled: Controllable | null,
  roster: readonly DynamicEntity[],
  moduleWindows: PresentationModuleWindows,
): ObjectWindowActions {
  const controlSelection = { current: controlled } as unknown as ControlSelection;
  const entityRoster = { all: () => roster } as unknown as EntityRoster;
  return new ObjectWindowActions(
    entityRoster,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    { current: 'map' } as never,
    undefined as never,
    undefined as never,
    controlSelection,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    moduleWindows,
    undefined as never,
    () => {},
  );
}

function fakeTarget(id: string): InspectedObject {
  return { id } as unknown as InspectedObject;
}

export function register(): void {
  test('object-window-actions: 関連一覧の見出しは操縦中の艦の窓だけ MODULES', () => {
    const moduleWindows = { open: () => {}, openAtDefault: () => {} };
    const actions = actionsWith(fakeShip('player'), [], moduleWindows);
    assert.equal(actions.relatedTitleFor(fakeTarget('ship-1')), 'MODULES');
    assert.equal(actions.relatedTitleFor(fakeTarget('other')), 'ORBITING');

    const baseActions = actionsWith(fakeShip('base'), [], moduleWindows);
    assert.equal(baseActions.relatedTitleFor(fakeTarget('ship-1')), 'MODULES');

    const enemyActions = actionsWith(fakeShip('enemy'), [], moduleWindows);
    assert.equal(enemyActions.relatedTitleFor(fakeTarget('ship-1')), 'ORBITING');

    const noneActions = actionsWith(null, [], moduleWindows);
    assert.equal(noneActions.relatedTitleFor(fakeTarget('ship-1')), 'ORBITING');
  });

  test('object-window-actions: 操縦中の艦の関連一覧は搭載部品で定義名を引く', () => {
    const opened: string[] = [];
    const moduleWindows: PresentationModuleWindows = {
      open: () => {},
      openAtDefault: (_ship, moduleId) => { opened.push(moduleId); },
    };
    const opener = { openProperties: () => {} } as unknown as PropertyWindowOpener;
    const actions = actionsWith(fakeShip('player'), [], moduleWindows);
    const items = actions.relatedItemsFor(fakeTarget('ship-1'), 0, opener);
    assert.deepEqual(items.map((item) => item.id), ['module:ship-1:cockpit-1', 'module:ship-1:tank-1']);
    // 定義が引ける部品は定義名、引けない部品は definitionId が表示名になる。
    assert.deepEqual(items.map((item) => item.label), ['操縦席', 'tank-unknown']);
    items[0].onFocus();
    assert.deepEqual(opened, ['cockpit-1']);

    const enemyActions = actionsWith(fakeShip('enemy'), [], moduleWindows);
    assert.deepEqual(enemyActions.relatedItemsFor(fakeTarget('ship-1'), 0, opener), []);
  });

  test('object-window-actions: 敵の検査は mapKind が enemy の個体だけを拾う', () => {
    const moduleWindows = { open: () => {}, openAtDefault: () => {} };
    const actions = actionsWith(
      null, [fakeEnemy('enemy-1'), fakeShip('player') as unknown as DynamicEntity], moduleWindows,
    );
    assert.notEqual(actions.inspectedEnemy('enemy-1'), null);
    assert.equal(actions.inspectedEnemy('enemy-2'), null);
    // 同じ id の艦が名簿に居ても敵としては拾わない。
    assert.equal(actions.inspectedEnemy('ship-1'), null);
  });
}
