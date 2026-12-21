// ship v4 の assembly・接舷 identity を検証し、実行時状態と相互変換する。
import { v3 } from '../../math/vec3';
import { finiteNonzeroQuat, qInvert, qRotate, type Quat } from '../../math/quat';
import type { SerializedVec3 } from '../../math/vec3';
import { ShipAssembly } from './ship-assembly';
import { SIDE_SLOTS, type SideSlot } from './ship-assembly-types';
import { sideMountTransform, sideSlotFromTransform } from './ship-assembly-transform';
import { SHIP_MODULE_CATALOG } from './ship-module-catalog';
import type { ShipModuleDefinition } from './ship-module-definition';
import { createShipModuleInstance, type ShipModuleInstance } from './ship-module-instance';

type SerializedShipModule = {
  readonly id: string;
  readonly definitionId: string;
  readonly hp: number;
  readonly temperature: number;
} & (
  | { readonly kind: 'cockpit' | 'thruster' | 'rcs' | 'armor' | 'docking_port' | 'dock' | 'decoupler' }
  // 弾薬の項目が無い記録は、開始時の積載で読む。
  | { readonly kind: 'weapon'; readonly rounds?: number; readonly mags?: number }
  | { readonly kind: 'tank'; readonly fuelKind: 'main' | 'rcs'; readonly fuel: number }
  | { readonly kind: 'radiator' | 'solar_panel'; readonly deployed: number }
  | { readonly kind: 'booster'; readonly fuel: number; readonly ignited: boolean }
);

interface SerializedShipConnection {
  readonly id: string;
  readonly parentId: string;
  readonly childId: string;
  readonly kind: 'axial' | 'side' | 'docking' | 'construction';
  readonly sideSlot?: SideSlot;
  readonly sideReversed?: boolean;
  readonly position: SerializedVec3;
  readonly rotation: Quat;
}

export interface SerializedShipAssembly {
  readonly playerOwned: boolean;
  readonly modules: readonly SerializedShipModule[];
  readonly connections: readonly SerializedShipConnection[];
  // 接続変換をそのまま使う記録の印。この項目が無い記録は旧形式として補正して読む。
  readonly explicitTransforms?: boolean;
}

export interface SerializedDockedVessel {
  readonly connectionId: string;
  readonly id: string;
  readonly name: string;
  // この接舷で生き残る船の id の下へ寄せた備蓄の持ち主の id。寄せた備蓄が
  // 無ければ無い。分離とラン決着で、寄せた備蓄を持ち主の id へ戻すためのもの。
  readonly stockpileOwnerId?: string;
}

export interface SerializedCollisionGrace {
  readonly otherId: string;
  readonly until: number;
}

function finite(value: number): boolean { return Number.isFinite(value); }

function validConnectionKind(value: unknown): value is SerializedShipConnection['kind'] {
  return value === 'axial' || value === 'side' || value === 'docking' || value === 'construction';
}

function validSideSlot(value: unknown): value is SideSlot {
  return typeof value === 'string' && SIDE_SLOTS.includes(value as SideSlot);
}

// 接続変換が有限で、回転がゼロでないか。
function validTransform(connection: SerializedShipConnection): boolean {
  const { position: p, rotation: q } = connection;
  return finite(p.x) && finite(p.y) && finite(p.z) && finiteNonzeroQuat(q);
}

// 旧 3 m cockpit と現在の module 長から、移行対象と現在の軸間隔を返す。
function cockpitAxialMigrationSpacing(
  parent: ShipModuleDefinition | null,
  child: ShipModuleDefinition | null,
): { readonly previous: number; readonly current: number } | null {
  if (parent?.kind !== 'cockpit' && child?.kind !== 'cockpit') return null;
  const previousLength = (definition: ShipModuleDefinition | null): number => (
    definition?.kind === 'cockpit' ? 3 : definition?.length ?? 0
  );
  return {
    previous: (previousLength(parent) + previousLength(child)) / 2,
    current: ((parent?.length ?? 0) + (child?.length ?? 0)) / 2,
  };
}

// definition の discriminant と可変値を検証し、正規化済み instance を返す。
function moduleState(serialized: SerializedShipModule): ShipModuleInstance {
  const definition = SHIP_MODULE_CATALOG.get(serialized.definitionId);
  if (definition === null || definition.kind !== serialized.kind) {
    throw new Error(`unknown or mismatched ship module definition: ${serialized.definitionId}`);
  }
  if (serialized.id.length === 0 || !finite(serialized.hp) || !finite(serialized.temperature)) {
    throw new Error(`invalid ship module state: ${serialized.id}`);
  }
  // kind ごとに、その kind が持つ可変欄を検査して instance を組む。
  if (serialized.kind === 'tank') {
    if (!finite(serialized.fuel) || definition.abilities.fuelKind !== serialized.fuelKind) {
      throw new Error(`invalid tank state: ${serialized.id}`);
    }
    return createShipModuleInstance(definition, serialized.id, serialized);
  }
  if (serialized.kind === 'booster') {
    if (!finite(serialized.fuel) || typeof serialized.ignited !== 'boolean') {
      throw new Error(`invalid booster state: ${serialized.id}`);
    }
    return createShipModuleInstance(definition, serialized.id, serialized);
  }
  if (serialized.kind === 'weapon') {
    const { rounds, mags } = serialized;
    if ((rounds !== undefined && !finite(rounds)) || (mags !== undefined && !finite(mags))) {
      throw new Error(`invalid weapon state: ${serialized.id}`);
    }
    return createShipModuleInstance(definition, serialized.id, serialized);
  }
  if (serialized.kind === 'radiator' || serialized.kind === 'solar_panel') {
    if (!finite(serialized.deployed)) throw new Error(`invalid deployable state: ${serialized.id}`);
    return createShipModuleInstance(definition, serialized.id, serialized);
  }
  return createShipModuleInstance(definition, serialized.id, serialized);
}

// module 1基の状態を直列化形へ写す。kind ごとの可変欄だけを載せる。
function serializedModule(module: ShipModuleInstance): SerializedShipModule {
  const base = {
    id: module.id, definitionId: module.definitionId, kind: module.kind,
    hp: module.hp, temperature: module.temperature,
  };
  switch (module.kind) {
    case 'tank': return { ...base, kind: module.kind, fuelKind: module.fuelKind, fuel: module.fuel };
    case 'weapon': return { ...base, kind: module.kind, rounds: module.rounds, mags: module.mags };
    case 'radiator': case 'solar_panel':
      return { ...base, kind: module.kind, deployed: module.deployed };
    case 'booster': return { ...base, kind: module.kind, fuel: module.fuel, ignited: module.ignited };
    case 'cockpit': case 'thruster': case 'rcs': case 'armor':
    case 'docking_port': case 'dock': case 'decoupler':
      return { ...base, kind: module.kind };
  }
}

// assembly の module state と接続木を v4 の平坦な直列化形へ畳む。
export function serializeShipAssembly(assembly: ShipAssembly): SerializedShipAssembly {
  return {
    playerOwned: assembly.playerOwned,
    explicitTransforms: true,
    modules: assembly.modules.map(serializedModule),
    // 接続は変換を分解して素の値へ畳む。任意項目は値があるときだけ載せる。
    connections: assembly.graph.map(connection => ({
      id: connection.id,
      parentId: connection.parentId,
      childId: connection.childId,
      kind: connection.kind,
      ...(connection.sideSlot === undefined ? {} : { sideSlot: connection.sideSlot }),
      ...(connection.sideReversed ? { sideReversed: true } : {}),
      position: { ...connection.childTransform.position },
      rotation: { ...connection.childTransform.rotation },
    })),
  };
}

// v4 の直列化形を検証し、接続木の親から子へ assembly を復元する。
export function deserializeShipAssembly(serialized: SerializedShipAssembly): ShipAssembly {
  if (typeof serialized?.playerOwned !== 'boolean' || !Array.isArray(serialized.modules)
    || !Array.isArray(serialized.connections) || serialized.modules.length === 0) {
    throw new Error('invalid ship assembly serialized data');
  }
  // module state と ID の一意性を接続木より先に確定する。
  const modules = new Map<string, ShipModuleInstance>();
  for (const value of serialized.modules) {
    const module = moduleState(value);
    if (modules.has(module.id)) throw new Error(`duplicate serialized ship module: ${module.id}`);
    modules.set(module.id, module);
  }
  if (serialized.connections.length !== modules.size - 1) throw new Error('serialized ship assembly is not a tree');
  // 各 edge の参照・種別・変換と、子の親が一意であることを検証する。
  const incoming = new Set<string>();
  const connectionIds = new Set<string>();
  for (const connection of serialized.connections) {
    if (typeof connection?.id !== 'string' || connection.id.length === 0
      || typeof connection.parentId !== 'string' || typeof connection.childId !== 'string'
      || !validConnectionKind(connection.kind)
      || (connection.sideSlot !== undefined && !validSideSlot(connection.sideSlot))
      || (connection.sideReversed !== undefined && typeof connection.sideReversed !== 'boolean')
      || connectionIds.has(connection.id) || incoming.has(connection.childId)
      || connection.parentId === connection.childId
      || !modules.has(connection.parentId) || !modules.has(connection.childId)
      || !validTransform(connection)) {
      throw new Error(`invalid serialized ship connection: ${connection.id}`);
    }
    connectionIds.add(connection.id);
    incoming.add(connection.childId);
  }
  const roots = [...modules.keys()].filter(id => !incoming.has(id));
  if (roots.length !== 1) throw new Error('serialized ship assembly must have one root');

  // root から到達可能になった edge を順に取り込み、cycle と切断を検出する。
  const assembly = new ShipAssembly(SHIP_MODULE_CATALOG, serialized.playerOwned);
  const rootId = roots[0];
  const root = rootId === undefined ? undefined : modules.get(rootId);
  if (root === undefined) throw new Error('serialized ship assembly root is missing');
  assembly.addRoot(root);
  const pending = [...serialized.connections];
  while (pending.length > 0) {
    const index = pending.findIndex(connection => assembly.module(connection.parentId) !== null);
    if (index < 0) throw new Error('serialized ship assembly contains a cycle');
    const connection = pending[index];
    if (connection === undefined) throw new Error('serialized ship connection is missing');
    pending.splice(index, 1);
    const module = modules.get(connection.childId);
    if (module === undefined) throw new Error(`serialized ship module is missing: ${connection.childId}`);
    let childTransform = {
      position: v3(connection.position.x, connection.position.y, connection.position.z),
      rotation: { ...connection.rotation },
    };
    let sideSlot = connection.sideSlot;
    // 旧形式の記録だけを補正する。印のある記録の変換は検証済みのまま使う。
    if (serialized.explicitTransforms !== true) {
      if (connection.kind === 'side') {
        const parentDefinition = assembly.definition(connection.parentId);
        const childDefinition = SHIP_MODULE_CATALOG.get(module.definitionId);
        if (connection.sideReversed) {
          if (parentDefinition !== null && childDefinition !== null && sideSlot !== undefined) {
            const forward = sideMountTransform(childDefinition, parentDefinition, sideSlot);
            const invRot = qInvert(forward.rotation);
            childTransform = {
              position: qRotate(invRot, v3(-forward.position.x, -forward.position.y, -forward.position.z)),
              rotation: invRot,
            };
          }
        } else {
          sideSlot = sideSlot ?? sideSlotFromTransform(childTransform) ?? undefined;
          if (parentDefinition !== null && childDefinition !== null && sideSlot !== undefined) {
            childTransform = sideMountTransform(parentDefinition, childDefinition, sideSlot);
          }
        }
      } else if (connection.kind === 'axial' && childTransform.position.z > 0) {
        const childDefinition = SHIP_MODULE_CATALOG.get(module.definitionId);
        if (childDefinition?.kind !== 'weapon') {
          childTransform = {
            position: v3(childTransform.position.x, childTransform.position.y, -childTransform.position.z),
            rotation: childTransform.rotation,
          };
        }
      }
      if (connection.kind === 'axial') {
        const spacing = cockpitAxialMigrationSpacing(
          assembly.definition(connection.parentId), SHIP_MODULE_CATALOG.get(module.definitionId),
        );
        if (spacing !== null && Math.abs(Math.abs(childTransform.position.z) - spacing.previous) < 1e-9) {
          const sign = childTransform.position.z < 0 ? -1 : 1;
          childTransform = {
            position: v3(childTransform.position.x, childTransform.position.y, sign * spacing.current),
            rotation: childTransform.rotation,
          };
        }
      }
    }
    assembly.addModule(
      module, connection.parentId, childTransform, connection.kind, connection.id, sideSlot, connection.sideReversed,
    );
  }
  assembly.assertValid();
  return assembly;
}

// 接舷船 identity が現在の docking edge と一対一に対応することを検証する。
export function deserializeDockedVessels(
  serialized: readonly SerializedDockedVessel[], assembly: ShipAssembly,
): readonly SerializedDockedVessel[] {
  if (!Array.isArray(serialized)) throw new Error('invalid docked vessel state');
  const connectionIds = new Set(assembly.dockingConnections().map(connection => connection.id));
  if (serialized.length !== connectionIds.size) throw new Error('docked vessel records do not match docking connections');
  const seen = new Set<string>();
  const vesselIds = new Set<string>();
  // 各記録の connectionId・船 id・name を検査して写す。備蓄の持ち主は、文字列で
  // なければ記録から外す(読み込みを止めない)。
  return serialized.map((record) => {
    if (record === null || typeof record !== 'object'
      || typeof record.connectionId !== 'string'
      || !connectionIds.has(record.connectionId) || seen.has(record.connectionId)
      || typeof record.id !== 'string' || record.id.length === 0
      || vesselIds.has(record.id) || typeof record.name !== 'string') {
      throw new Error(`invalid docked vessel record: ${record.connectionId}`);
    }
    seen.add(record.connectionId);
    vesselIds.add(record.id);
    const { stockpileOwnerId, ...kept } = record;
    return {
      ...kept,
      ...(typeof stockpileOwnerId === 'string' && stockpileOwnerId.length > 0
        ? { stockpileOwnerId } : {}),
    };
  });
}
