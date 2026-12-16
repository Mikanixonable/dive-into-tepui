// 進行中の航行指令のうち、目標が消滅したものを持つ艦を読む。目標の解決には、求解と同じ
// transferTargetOf を使う。天体は消滅しないため、実質の対象は敵・味方艦・基地・標識の消滅。
// 中断した指令は問いかけの経路が扱うので、ここでは到着の記録を持つ進行中の指令だけを見る。
import { isModularShip, type ModularShip } from '../ship/modular-ship';
import type { DynamicEntity } from '../dynamic/entity/dynamic-entity';
import type { CelestialBodies } from '../celestial/celestial-bodies';
import type { OrbitSlotRegistry } from './orbit-slot-registry';
import type { OrbitSlotCatalogAccess } from './orbit-slot-family';
import { transferTargetOf } from './transfer-target';

// 進行中の航行指令の目標が、もう解決できない艦。目標が残っている艦・指令の無い艦・
// 中断した指令だけを持つ艦は含まない。
export function failedNavigationCommandShips(
  entities: readonly DynamicEntity[],
  celestialBodies: CelestialBodies,
  slots: OrbitSlotRegistry,
  catalog: OrbitSlotCatalogAccess | null,
  simTime: number,
): readonly ModularShip[] {
  const failed: ModularShip[] = [];
  for (const entity of entities) {
    if (!isModularShip(entity)) continue;
    const goal = entity.plan.activeNavigationCommand;
    if (goal === null) continue;
    if (transferTargetOf(
      goal.targetId, celestialBodies, entities, slots, catalog, simTime,
    ) !== null) continue;
    failed.push(entity);
  }
  return failed;
}
