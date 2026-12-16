// サルベージ経済の価格・費用・速度。SPEC GAME.md §8.3。修理と建造の両方から読む。
// 値の型だけを輸入する葉モジュール。
import type { ShipAssembly } from './ship-assembly';
import type { ShipModuleDefinition } from './ship-module-definition';

// 新品モジュールの価格は乾燥質量 1 kg あたり素材 1。
export const MATERIAL_PER_DRY_MASS_KG = 1; // 素材/kg

// モジュール価格 [素材]。新品の価格は乾燥質量 [kg] × 1 素材/kg。
export function moduleMaterialPrice(definition: ShipModuleDefinition): number {
  return definition.dryMass * MATERIAL_PER_DRY_MASS_KG;
}

// 修理費は、失った HP の割合 × モジュール価格 × 0.3。
export const REPAIR_COST_FRACTION = 0.3;

// HP 1 あたりの修理費 [素材/HP]。
export function repairMaterialCostPerHp(definition: ShipModuleDefinition): number {
  return moduleMaterialPrice(definition) * REPAIR_COST_FRACTION / definition.maxHp;
}

// ドック接続中の修理の速度 [HP/秒]。
export const REPAIR_RATE_HP_PER_SEC = 10;

// 建造の組立速度 [kg/秒]。新しく加わるモジュールの総乾燥質量をこの速度で組む。
export const ASSEMBLY_RATE_KG_PER_SEC = 10;

// 建造の費用と時間の見込み。
export interface ConstructionEstimate {
  // 新しく加わるモジュールの価格の合計 [素材]。
  readonly cost: number;
  // 新しく加わるモジュールの総乾燥質量 ÷ 10 kg/秒 [秒]。
  readonly seconds: number;
  // 新しく加わるモジュールの総乾燥質量 [kg]。
  readonly dryMass: number;
}

// 建造開始時のモジュール id の集合を起点に、いま新しく加わっているモジュールの
// 費用と組立時間を見積もる。付け替えは id が保たれるため新品に数えず、複製・
// 設計図は新しい id になるため新品に数える。置いてから撤去したものは最終集合に
// 無いため数えない。撤去した既存モジュールの素材は戻らない。
export function constructionEstimate(
  assembly: ShipAssembly,
  startModuleIds: ReadonlySet<string>,
): ConstructionEstimate {
  let cost = 0;
  let dryMass = 0;
  for (const module of assembly.modules) {
    if (startModuleIds.has(module.id)) continue;
    const definition = assembly.definition(module.id);
    if (definition === null) continue;
    cost += moduleMaterialPrice(definition);
    dryMass += definition.dryMass;
  }
  return { cost, seconds: dryMass / ASSEMBLY_RATE_KG_PER_SEC, dryMass };
}
