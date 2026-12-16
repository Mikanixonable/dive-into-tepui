// 直列化された実体の種別タグから、その具象クラスの静的側を引く。基底のモジュールから具象を
// 引くと、基底 → 具象 → 基底の実行時循環になるので、辞書は具象だけを import するここに置く。
import type * as THREE from 'three/webgpu';
import { ModularShip, type SerializedModularShip } from '../../ship/modular-ship';
import { Bullet, type SerializedBullet } from './bullet';
import { DebrisPiece, type SerializedDebrisPiece } from './debris-piece';
import { LegacyMetalEnemy, type SerializedLegacyMetalEnemy } from './legacy-metal-enemy';
import { AssemblyEnemy, type SerializedAssemblyEnemy } from './assembly-enemy';
import { AmmoPickup, MaterialPickup, RcsFuelPickup, type SerializedAmmoPickup, type SerializedMaterialPickup, type SerializedRcsFuelPickup } from './pickup';
import type { DynamicEntity } from './dynamic-entity';
import type { EntityRegistry, SpawnGate } from '../entity-registry';

// エンティティ1体分のシリアライズ形式。kind で具象を判別する。
export type SerializedDynamicEntity =
  | SerializedModularShip
  | SerializedLegacyMetalEnemy
  | SerializedAssemblyEnemy
  | SerializedAmmoPickup
  | SerializedRcsFuelPickup
  | SerializedMaterialPickup
  | SerializedBullet
  | SerializedDebrisPiece;

// 実体クラスの静的側。直列化した実体の復元はここから引く。新しく作る引数は具象の create が持つ。
export interface DynamicEntityClass {
  // 直列化した形の具象タグ。
  readonly kind: SerializedDynamicEntity['kind'];
  // 復元に外部リソースのロードが必要な場合、ロード完了を判定する述語関数。不要なら null。
  spawnGate(serialized: SerializedDynamicEntity): SpawnGate | null;
  // serialized を、記録した時刻の状態として復元する。id は registry の採番器から取り直す。gate が
  // あるなら、それが通ってから呼ぶこと。
  deserialize(serialized: SerializedDynamicEntity, registry: EntityRegistry, scene: THREE.Scene): DynamicEntity;
}

const ENTITY_CLASSES: readonly DynamicEntityClass[] = [
  ModularShip, LegacyMetalEnemy, AssemblyEnemy, AmmoPickup, RcsFuelPickup, MaterialPickup, Bullet, DebrisPiece,
];

// 直列化された種別タグは未検証の文字列なので、知らない種別なら null を返す。
export function findEntityClass(kind: string): DynamicEntityClass | null {
  return ENTITY_CLASSES.find((c) => c.kind === kind) ?? null;
}

// 直列化した実体が敵のものか。組み立て型へ統一する前のセーブにある金属の敵機も、読み込み時に
// 敵へ変換されるので敵として数える。
export function isSerializedEnemy(serialized: SerializedDynamicEntity): boolean {
  return serialized.kind === AssemblyEnemy.kind || serialized.kind === LegacyMetalEnemy.kind;
}
