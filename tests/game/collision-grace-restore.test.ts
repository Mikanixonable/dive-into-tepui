// 分離直後の衝突猶予が直列化・復元を跨いで実効することの回帰テスト。
// ModularShip の実体は描画資源の読込を要するため、運動・組立・能力は実物で、
// 船体としての顔だけを代役で組み、接続操作そのものを試す(material-dock と同じ流儀)。
import * as assert from 'node:assert/strict';
import type * as THREE from 'three/webgpu';
import { test } from '../harness';
import { Q_IDENTITY } from '../../src/math/quat';
import { v3 } from '../../src/math/vec3';
import { kinematicState } from '../../src/physics/kinematic-state';
import type { ModularShip } from '../../src/game/ship/modular-ship';
import { ModularShipMotion } from '../../src/game/ship/modular-ship-motion';
import { ShipCapabilities } from '../../src/game/ship/ship-capabilities';
import { ModularShipConnectionOperations } from '../../src/game/ship/modular-ship-connection-operations';
import { createDefaultCombatPreset } from '../../src/game/ship/ship-presets';
import { EntityIdAllocators } from '../../src/game/dynamic/entity/entity-id';
import type { EntityRegistry } from '../../src/game/dynamic/entity-registry';

// 運動・組立・能力は実物で、船体としての顔だけを代役で組んだ船。接続操作の持ち主として渡す。
function makeShip(id: string, simTime: number): ModularShip {
  const assembly = createDefaultCombatPreset();
  const state = kinematicState<'eci'>(simTime, v3(1, 0, 0), v3(0, 1, 0));
  const motion = new ModularShipMotion(assembly, state, { q: Q_IDENTITY, w: v3(), inertia: v3(1, 1, 1) });
  const host = {
    ship: null as unknown as ModularShip,
    id,
    name: id,
    scene: {} as unknown as THREE.Scene,
    assembly,
    capabilities: new ShipCapabilities(assembly, null),
    motion,
    registry: {
      idAllocators: new EntityIdAllocators(),
      events: { record: (): void => {} },
      pendingEnemyCount: 0,
      add: (): void => {},
      spawnWhenReady: (): void => {},
    } as unknown as EntityRegistry,
    createShip: (): ModularShip => { throw new Error('not used'); },
    clearTransientCommands: (): void => {},
    syncAssemblyDerivedState: (): void => {},
  };
  const connections = new ModularShipConnectionOperations(host);
  const ship = { id, name: id, assembly, motion, connections } as unknown as ModularShip;
  host.ship = ship;
  return ship;
}

export function register(): void {
  test('collision-grace: 復元した猶予は再適用で運動側に実効し、期限後は接触が戻る', () => {
    const simTime = 100;
    const until = simTime + 30;
    // 保存側: 分離で両側に記録された猶予を直列化する。
    const savedA = makeShip('entity-1', simTime);
    const savedB = makeShip('entity-2', simTime);
    savedA.connections.setCollisionGrace(savedB.id, until);
    savedB.connections.setCollisionGrace(savedA.id, until);
    const graceA = savedA.connections.serializeCollisionGrace(simTime);
    const graceB = savedB.connections.serializeCollisionGrace(simTime);

    // 復元側: 記録だけでは運動側に効かず、全船が揃ってから再適用すると効く。
    const shipA = makeShip('entity-1', simTime);
    const shipB = makeShip('entity-2', simTime);
    shipA.connections.deserializeConnectionState([], graceA, simTime);
    shipB.connections.deserializeConnectionState([], graceB, simTime);
    assert.equal(shipA.motion.contactsAllowedWith(shipB.motion, simTime), true);
    for (const ship of [shipA, shipB]) ship.connections.applyCollisionGrace([shipA, shipB]);
    assert.equal(shipA.motion.contactsAllowedWith(shipB.motion, simTime), false);
    assert.equal(shipB.motion.contactsAllowedWith(shipA.motion, simTime), false);
    assert.equal(shipA.motion.contactsAllowedWith(shipB.motion, until + 1), true);
    assert.equal(shipB.motion.contactsAllowedWith(shipA.motion, until + 1), true);
  });

  test('collision-grace: 相手のいない猶予記録は再適用で捨てられる', () => {
    const simTime = 100;
    const ship = makeShip('entity-1', simTime);
    ship.connections.deserializeConnectionState(
      [], [{ otherId: 'entity-9', until: simTime + 30 }], simTime,
    );
    ship.connections.applyCollisionGrace([ship]);
    assert.deepEqual(ship.connections.serializeCollisionGrace(simTime), []);
  });
}
