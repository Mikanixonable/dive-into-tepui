// 接舷済み船体を、指定接舷部から修理する。
import type { ShipAssembly } from './ship-assembly';
import { repairMaterialCostPerHp, REPAIR_RATE_HP_PER_SEC } from './ship-material-pricing';

// 1 ステップの修理で適用するモジュールごとの回復量。
export interface RepairStepItem {
  readonly moduleId: string;
  readonly hp: number;
}

// 1 ステップの修理の計画。適用する回復量の列と、その費用、修理の完了を返す。
export interface RepairStep {
  readonly items: readonly RepairStepItem[];
  // 修理が進むぶんの費用 [素材]。
  readonly cost: number;
  // すべてのモジュールが満タンになるか。
  readonly complete: boolean;
}

// 修理の進行。残りの欠損 HP とその費用、推定残り時間、素材不足による停止を返す。
export interface RepairProgress {
  // 残りの欠損 HP の合計。
  readonly missingHp: number;
  // 残りの欠損をすべて直す費用 [素材]。
  readonly cost: number;
  // 残りの欠損を 10 HP/秒で直す推定残り時間 [秒]。
  readonly seconds: number;
  // 使える素材が足りず、修理が 1 HP も進めない。
  readonly stalled: boolean;
}

// HP の浮動小数ダスト。残りがこれ以下なら満タン扱いにする。
const REPAIR_HP_EPSILON = 1e-9;

// 欠損のあるモジュールごとの、欠損 HP と HP あたりの修理費。assembly の順。
interface RepairDeficit {
  readonly moduleId: string;
  readonly missingHp: number;
  readonly costPerHp: number;
}

function repairDeficits(assembly: ShipAssembly): RepairDeficit[] {
  const deficits: RepairDeficit[] = [];
  for (const module of assembly.modules) {
    const definition = assembly.definition(module.id);
    if (definition === null) throw new Error(`missing ship module definition: ${module.id}`);
    const missingHp = Math.max(0, definition.maxHp - module.hp);
    if (missingHp <= REPAIR_HP_EPSILON) continue;
    deficits.push({ moduleId: module.id, missingHp, costPerHp: repairMaterialCostPerHp(definition) });
  }
  return deficits;
}

// dockId の dock が修理に使える状態か確かめる。使えなければ理由を投げる。
export function assertRepairableDock(assembly: ShipAssembly, dockId: string): void {
  const dock = assembly.module(dockId);
  if (dock?.kind !== 'dock') {
    throw new Error(`not a docking module: ${dockId}`);
  }
  if (dock.hp <= 0) throw new Error(`docking module is destroyed: ${dockId}`);
  if (!assembly.isDockingPortOccupied(dockId)) throw new Error(`docking module is not connected: ${dockId}`);
}

/** 健全かつ接続済みの dock から、統合船体の全 module HP を即時回復する。 */
export function repairDockedAssembly(assembly: ShipAssembly, dockId: string): number {
  assertRepairableDock(assembly, dockId);
  let repaired = 0;
  for (const module of assembly.modules) {
    const definition = assembly.definition(module.id);
    if (definition === null) throw new Error(`missing ship module definition: ${module.id}`);
    const maxHp = definition.maxHp;
    repaired += Math.max(0, maxHp - module.hp);
    assembly.setHp(module.id, maxHp);
  }
  return repaired;
}

// simDt [秒]のあいだドック接続中で修理を進めるとき、HP の予算と使える素材の範囲で
// 修理できるぶんを計画する。モジュールは assembly の順に直し、費用は修理が進む
// ぶんだけかかる。HP の予算か素材が尽きればそこで止まる。
export function planRepairStep(
  assembly: ShipAssembly, simDt: number, availableMaterial: number,
): RepairStep {
  let hpBudget = REPAIR_RATE_HP_PER_SEC * simDt;
  let remainingMaterial = availableMaterial;
  const items: RepairStepItem[] = [];
  let cost = 0;
  let incomplete = false;
  for (const deficit of repairDeficits(assembly)) {
    const affordableHp = deficit.costPerHp > 0 ? remainingMaterial / deficit.costPerHp : deficit.missingHp;
    const hp = Math.min(deficit.missingHp, hpBudget, affordableHp);
    if (hp <= REPAIR_HP_EPSILON) {
      incomplete = true;
      break;
    }
    items.push({ moduleId: deficit.moduleId, hp });
    const itemCost = hp * deficit.costPerHp;
    cost += itemCost;
    remainingMaterial -= itemCost;
    hpBudget -= hp;
    if (hp < deficit.missingHp - REPAIR_HP_EPSILON) {
      incomplete = true;
      break;
    }
  }
  return { items, cost, complete: !incomplete };
}

// 使える素材の量から、assembly の修理の進行を見積もる。修理そのものは進めない。
export function repairProgressOf(assembly: ShipAssembly, availableMaterial: number): RepairProgress {
  const deficits = repairDeficits(assembly);
  let missingHp = 0;
  let cost = 0;
  for (const deficit of deficits) {
    missingHp += deficit.missingHp;
    cost += deficit.missingHp * deficit.costPerHp;
  }
  const first = deficits[0];
  const stalled = first !== undefined && first.costPerHp > 0
    && availableMaterial / first.costPerHp <= REPAIR_HP_EPSILON;
  return { missingHp, cost, seconds: missingHp / REPAIR_RATE_HP_PER_SEC, stalled };
}
