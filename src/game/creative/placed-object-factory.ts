// クリエイティブモードの配置で置く物体を生成する。種類ごとの既定名・色・id 採番と、
// 基地の組み立てをここが持つ。自機は実体ではなく配置の指定で返す。
import { EntityIdAllocator, type EntityIdAllocators } from '../dynamic/entity/entity-id';
import { AmmoPickup, RcsFuelPickup } from '../dynamic/entity/pickup';
import { generateRandomName } from '../random-name';
import { createBasePreset } from '../ship/ship-presets';
import { generateDriftingEnemy } from '../stages/enemy-generator';
import type { ObjectPlacementSelection } from './object-placer-panel';
import type * as THREE from 'three/webgpu';
import type { KinematicState } from '../../physics/kinematic-state';
import type { DynamicEntity } from '../dynamic/entity/dynamic-entity';
import type { ShipAssembly } from '../ship/ship-assembly';

// 配置で立てる艦の生成引数。名前・状態・id と、基地の場合の組み立てだけ。
export interface PlacedShipInit {
  readonly name: string;
  readonly state: KinematicState;
  readonly id: string;
  readonly assembly?: ShipAssembly;
}

// 置くと決まった物体。自機は実体ではなく配置の指定で表す。
export type PlacedObject =
  | { readonly kind: 'ship'; readonly init: PlacedShipInit }
  | { readonly kind: 'entity'; readonly entity: DynamicEntity };

// 配置した自機の id の、次に発番する連番。
export interface SerializedPlacedObjectFactory {
  readonly playerIdAllocator: number;
}

export class PlacedObjectFactory {
  private readonly playerIdAllocator: EntityIdAllocator;

  // scene と idAllocators は生成に使う資源。playerIdCounter は配置した自機の id の
  // 次に発番する連番で、省けば連番の初めから発番する。
  private constructor(
    private readonly scene: THREE.Scene,
    private readonly idAllocators: EntityIdAllocators,
    playerIdCounter = 0,
  ) {
    this.playerIdAllocator = new EntityIdAllocator('creative-player-', playerIdCounter);
  }

  // 新しいランの生成器を、連番の初めから組む。
  public static create(scene: THREE.Scene, idAllocators: EntityIdAllocators): PlacedObjectFactory {
    return new PlacedObjectFactory(scene, idAllocators);
  }

  // 直列化した連番から復元する。
  public static deserialize(
    serialized: SerializedPlacedObjectFactory, scene: THREE.Scene, idAllocators: EntityIdAllocators,
  ): PlacedObjectFactory {
    return new PlacedObjectFactory(scene, idAllocators, serialized.playerIdAllocator);
  }

  // 配置した自機の id の連番を直列化した形へ畳む。
  public serialize(): SerializedPlacedObjectFactory {
    return { playerIdAllocator: this.playerIdAllocator.serialize() };
  }

  // 種類ごとに実体を作り、id を採番して、空欄の名前を種類ごとの既定名で埋める。
  public createObject(name: string, selection: ObjectPlacementSelection, state: KinematicState): PlacedObject {
    // 自機は生成引数、それ以外は実体として返す。
    switch (selection) {
      case 'combat-ship': {
        const id = this.playerIdAllocator.next();
        return { kind: 'ship', init: { name: name.trim() || generateRandomName('player'), state, id } };
      }
      case 'enemy': {
        const finalName = name.trim() || generateRandomName('enemy');
        return {
          kind: 'entity',
          entity: generateDriftingEnemy(
            finalName, state, '#ff6a00', '#ff6a00', this.scene, this.idAllocators,
          ),
        };
      }
      case 'ammo':
        {
          const finalName = name.trim() || generateRandomName('ammo');
        return {
          kind: 'entity',
          entity: AmmoPickup.create({ state, name: finalName }, this.scene, this.idAllocators),
        };
        }
      case 'fuel':
        {
          const finalName = name.trim() || generateRandomName('fuel');
        return {
          kind: 'entity',
          entity: RcsFuelPickup.create({ state, name: finalName }, this.scene, this.idAllocators),
        };
        }
      case 'base-ship': {
        const id = this.playerIdAllocator.next();
        return {
          kind: 'ship',
          init: {
            name: name.trim() || generateRandomName('base'), state, id, assembly: createBasePreset(),
          },
        };
      }
      case 'orbit-slot':
        throw new Error('createObject: 軌道標識は実体ではないのでここには来ない');
    }
  }
}
