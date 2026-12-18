// 船体モジュールの不変な寸法・質量・能力・衝突プリミティブを定義する。
import { finiteNonzeroVec, finiteVec, frozenVec, unitVec, v3, type Vec3 } from '../../math/vec3';

// 建造可能な部品の種別。表示・物理・保存はこのタグを共有するが、振る舞いは instance の状態を読む。
export type ShipModuleKind =
  'cockpit' | 'tank' | 'thruster' | 'rcs' | 'weapon' | 'armor' | 'radiator' | 'solar_panel' |
  'booster' | 'docking_port' | 'dock' | 'decoupler';
export type FuelKind = 'main' | 'rcs';
export type ShipModuleCategory = 'command' | 'fuel' | 'propulsion' | 'combat' | 'utility';

// kind ごとの建造カテゴリ。category を明示しない定義の既定分類でもある。
export const SHIP_MODULE_CATEGORY_BY_KIND: Readonly<Record<ShipModuleKind, ShipModuleCategory>> = {
  cockpit: 'command', dock: 'command', docking_port: 'utility',
  tank: 'fuel', booster: 'propulsion', thruster: 'propulsion', rcs: 'propulsion',
  weapon: 'combat', armor: 'combat', radiator: 'utility', solar_panel: 'utility', decoupler: 'utility',
};

// 軸方向の端面の使い道。
// 'none' は接続しない端、'structural' はこの端で他へ付くことも他がこの端へ付くこともできる端、
// 'receive' は他がこの端へ付くことだけできる端(建造ドックの結合面)。
type AxialFaceUse = 'none' | 'structural' | 'receive';

// 軸方向の両端面の使い道。front は +Z 端、back は −Z 端。
export interface AxialFaces {
  readonly front: AxialFaceUse;
  readonly back: AxialFaceUse;
}

// 円柱は機体座標系で定義する。axis は単位ベクトル、半長 halfLength と半径 radius は m。
export interface LocalCappedCylinder {
  readonly center: Vec3;
  readonly axis: Vec3;
  readonly halfLength: number;
  readonly radius: number;
}

// 数値の能力は「健全な instance だけを集計する」静的値である。
// 燃料の表示量と運動に加える質量は単位が異なるため、換算率を definition に固定する。
interface ShipModuleAbilities {
  readonly fuelKind?: FuelKind;
  readonly fuelCapacity?: number;
  readonly fuelMassPerUnit?: number; // kg / fuel unit
  readonly thrust?: number; // N
  readonly torque?: number; // N m
  readonly fuelConsumptionRate?: number; // fuel unit/s
  readonly powerGeneration?: number; // W
  readonly radiationArea?: number; // m²
  readonly weaponDamage?: number;
  readonly fireRate?: number; // rounds/s
  readonly muzzleVelocity?: number; // m/s
  readonly armorReduction?: number; // 0..1
}

export interface ShipModuleDefinition {
  readonly id: string;
  readonly kind: ShipModuleKind;
  readonly name: string;
  readonly category?: ShipModuleCategory;
  readonly length: number; // m, +Z 軸方向
  readonly diameter: number; // m
  readonly axialFaces: AxialFaces;
  readonly dryMass: number; // kg
  readonly maxHp: number;
  readonly modelId: string;
  readonly solidPrimitives: readonly LocalCappedCylinder[];
  // 砲身先端の位置。モジュール局所 [m] で、発射はこの順に交互に巡る。
  readonly muzzles: readonly Vec3[];
  // 給弾ベルトの取り込み口。モジュール局所 [m] で、ベルトはここから +X 方向へ伸びる。
  readonly feedPort: Vec3;
  // 空薬莢の排出口。モジュール局所 [m] で、薬莢はここから -X 方向へ出る。
  readonly ejectionPort: Vec3;
  // 空になったベルトリンクとマガジン外枠の排出口。モジュール局所 [m] で、外枠はここから -X 方向へ出る。
  readonly linkExitPort: Vec3;
  readonly abilities: ShipModuleAbilities;
}

// 正の有限数でなければ失敗にする。
function finitePositive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`ship module ${label} must be positive`);
  return value;
}

// 定義と入れ子の配列・値をすべて凍結して返す。プリミティブの軸は単位化する。
function freezeDefinition(definition: ShipModuleDefinition): ShipModuleDefinition {
  const primitives = definition.solidPrimitives.map((primitive) => Object.freeze({
    center: frozenVec(primitive.center),
    axis: frozenVec(unitVec(primitive.axis)),
    halfLength: primitive.halfLength,
    radius: primitive.radius,
  }));
  // 浅い複製を凍結し、入れ子だけ個別に写してから凍結したもので上書きする。
  return Object.freeze({
    ...definition,
    axialFaces: Object.freeze({ ...definition.axialFaces }),
    solidPrimitives: Object.freeze(primitives),
    muzzles: Object.freeze(definition.muzzles.map(frozenVec)),
    feedPort: frozenVec(definition.feedPort),
    ejectionPort: frozenVec(definition.ejectionPort),
    linkExitPort: frozenVec(definition.linkExitPort),
    abilities: Object.freeze({ ...definition.abilities }),
  });
}

// definition を検証し、入れ子の配列・値まで凍結して返す。
export function defineShipModule(
  definition: Omit<ShipModuleDefinition, 'solidPrimitives'> & {
    readonly solidPrimitives: readonly LocalCappedCylinder[];
  },
): ShipModuleDefinition {
  // 寸法・識別子・端面の使い道の検査。
  finitePositive(definition.length, 'length');
  finitePositive(definition.diameter, 'diameter');
  finitePositive(definition.dryMass, 'dryMass');
  finitePositive(definition.maxHp, 'maxHp');
  if (definition.id.length === 0 || definition.modelId.length === 0) {
    throw new Error('ship module id and modelId must not be empty');
  }
  for (const use of [definition.axialFaces.front, definition.axialFaces.back]) {
    if (use !== 'none' && use !== 'structural' && use !== 'receive') {
      throw new Error(`invalid axial face use: ${definition.id}`);
    }
  }
  // 接触プリミティブと砲口・排出口の位置の検査。
  if (definition.solidPrimitives.length === 0) throw new Error('ship module needs a solid primitive');
  for (const primitive of definition.solidPrimitives) {
    finitePositive(primitive.halfLength, 'primitive halfLength');
    finitePositive(primitive.radius, 'primitive radius');
    if (!finiteVec(primitive.center)) throw new Error('primitive center must be finite');
    if (!finiteNonzeroVec(primitive.axis)) throw new Error('primitive axis must be nonzero');
  }
  for (const muzzle of definition.muzzles) {
    if (!finiteVec(muzzle)) {
      throw new Error('muzzle position must be finite');
    }
  }
  for (const [label, port] of [
    ['feed port', definition.feedPort],
    ['ejection port', definition.ejectionPort],
    ['link exit port', definition.linkExitPort],
  ] as const) {
    if (!finiteVec(port)) {
      throw new Error(`${label} must be finite`);
    }
  }
  for (const value of Object.values(definition.abilities)) {
    if (typeof value === 'number' && (!Number.isFinite(value) || value < 0)) {
      throw new Error(`ship module abilities must be finite and nonnegative: ${definition.id}`);
    }
  }
  return freezeDefinition(definition);
}

// +Z 軸を長手方向とする原点中心の円柱 primitive を作る。
export function bodyPrimitive(length: number, radius = 3): LocalCappedCylinder {
  return { center: v3(), axis: v3(0, 0, 1), halfLength: length / 2, radius };
}
