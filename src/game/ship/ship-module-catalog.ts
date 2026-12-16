// 建造・preset・保存復元が共有する船体モジュール定義を検索可能な一覧として提供する。
import { lerp } from '../../math/scalar';
import { v3, type Vec3 } from '../../math/vec3';
import {
  bodyPrimitive, defineShipModule, type AxialFaces, type FuelKind, type LocalCappedCylinder,
  type ShipModuleCategory, type ShipModuleDefinition, type ShipModuleKind,
} from './ship-module-definition';

const MODULE_NAMES: Readonly<Record<string, string>> = {
  'cockpit-standard': 'コックピット',
  'tank-3-main': '主燃料タンク 3m', 'tank-6-main': '主燃料タンク 6m',
  'tank-12-main': '主燃料タンク 12m', 'tank-3-rcs': 'RCSタンク 3m',
  'tank-6-rcs': 'RCSタンク 6m', 'tank-12-rcs': 'RCSタンク 12m',
  'tank-combat-main': '戦闘用主燃料タンク', 'tank-combat-rcs': '戦闘用RCSタンク',
  'thruster-standard': '主推進器', 'rcs-standard': 'RCSスラスター', 'rcs-combat': '戦闘用RCS',
  'weapon-gatling': '機関砲', 'armor-standard': '装甲', 'armor-combat': '戦闘用装甲',
  'radiator-standard': 'ラジエーター', 'solar-panel-standard': '太陽電池',
  'booster-standard': 'ブースター', 'docking-port-standard': 'ドッキングポート',
  'dock-standard': '建造ドック', 'decoupler-standard': 'デカプラー',
};

const CATEGORY_BY_KIND: Readonly<Record<ShipModuleKind, ShipModuleCategory>> = {
  cockpit: 'command', dock: 'command', docking_port: 'utility',
  tank: 'fuel', booster: 'propulsion', thruster: 'propulsion', rcs: 'propulsion',
  weapon: 'combat', armor: 'combat', radiator: 'utility', solar_panel: 'utility', decoupler: 'utility',
};

// kind ごとの軸方向端面の既定の使い道。モデルの実形状(砲口・ノズル・結合面の向き)に対応する。
const AXIAL_FACES_BY_KIND: Readonly<Record<ShipModuleKind, AxialFaces>> = {
  cockpit: { front: 'structural', back: 'structural' },
  tank: { front: 'structural', back: 'structural' },
  armor: { front: 'structural', back: 'structural' },
  rcs: { front: 'structural', back: 'structural' },
  decoupler: { front: 'structural', back: 'structural' },
  // 砲口側の前端は機能を持つ面なので、後端の結合面だけで付く。
  weapon: { front: 'none', back: 'structural' },
  // ノズル側の後端は機能を持つ面なので、前端の結合面だけで付く。
  thruster: { front: 'structural', back: 'none' },
  booster: { front: 'structural', back: 'none' },
  // 後端の幹で付き、前端の結合面は接舷・建造で使う。建造ドックの結合面は他が付くための面。
  dock: { front: 'receive', back: 'structural' },
  docking_port: { front: 'none', back: 'structural' },
  // 側面取り付け専用。
  solar_panel: { front: 'none', back: 'none' },
  radiator: { front: 'none', back: 'none' },
};

// 標準の円筒接触形状を既定にし、個別モジュールだけ固有の接触形状と直径を渡す。
function moduleDefinition(
  id: string, kind: ShipModuleKind, length: number, maxHp: number, dryMass: number,
  abilities: ShipModuleDefinition['abilities'] = {}, radius = 3, modelId = id, muzzles: readonly Vec3[] = [],
  feedPort: Vec3 = v3(), solids?: readonly LocalCappedCylinder[],
  ports: { ejection: Vec3; linkExit: Vec3 } = { ejection: v3(), linkExit: v3() },
  diameter = 6,
): ShipModuleDefinition {
  return defineShipModule({
    id, kind, name: MODULE_NAMES[id] ?? id, category: CATEGORY_BY_KIND[kind], length, diameter, dryMass, maxHp, modelId,
    axialFaces: AXIAL_FACES_BY_KIND[kind],
    solidPrimitives: solids ?? [bodyPrimitive(length, radius)], muzzles, feedPort,
    ejectionPort: ports.ejection, linkExitPort: ports.linkExit, abilities,
  });
}

// 燃料タンクのモジュール定義。モデルは省略時に id と同名のものを引く。
function tank(
  id: string, length: number, fuelKind: FuelKind, capacity: number, dryMass = 250,
  fuelMassPerUnit = 1, modelId = id,
): ShipModuleDefinition {
  return moduleDefinition(
    id, 'tank', length, 80, dryMass, { fuelKind, fuelCapacity: capacity, fuelMassPerUnit }, 3, modelId,
  );
}

// 既定船の実慣性に対して基準角加速度約 1.4 rad/s² を得る RCS 実トルク [N m]。
const RCS_MODULE_TORQUE = 24_000;

// 回転砲の砲身先端 [m]。モジュール局所で、後端の結合面 (-0.5) から 3 m。
const GATLING_MUZZLES = [v3(0, 0, 2.5)];
// 給弾ベルトの取り込み口 [m]。砲架下の給弾塔の口で、ベルトはここから +X へ伸びる。
const GATLING_FEED_PORT = v3(0, -1.95, 0);
// 空薬莢の排出口 [m]。機関部の下から -X 側へ下る排莢樋の末端。
const GATLING_EJECTION_PORT = v3(-2.08, -1.38, 0.51);
// 空リンク・マガジン外枠の排出口 [m]。給弾塔の -X 面の開口の少し外。
const GATLING_LINK_EXIT_PORT = v3(-0.86, -1.95, 0.3);

// 展開部品の実体は、座板・脚・台座・駆動部でできた取付構造まで。翼列は展開で実体から外れるので
// 接触形状に含めず、取付構造の束(座板の張り出しを含む半径)を包む円柱で近似する。
const DEPLOYABLE_MOUNT_PRIMITIVE: LocalCappedCylinder = {
  center: v3(), axis: v3(0, 0, 1), halfLength: 0.55, radius: 1.35,
};

// 結合機構モジュールの実体は、直径 3.0 m の機構頭部と細い幹、船体曲面へ伏せる座板・脚・
// 襟環の取付構造まで。取付構造は後端面の外へ張り出すので、両者を束ねて包む円柱で近似する。
const DOCK_MODULE_PRIMITIVE: LocalCappedCylinder = {
  center: v3(0, 0, -0.05), axis: v3(0, 0, 1), halfLength: 0.55, radius: 1.65,
};

// 船殻の輪郭。Z は全長 9 m の後端から前端、radius は断面の最大半径 [m]。
export const COCKPIT_HULL_PROFILE: readonly { readonly z: number; readonly radius: number }[] = [
  { z: -4.5, radius: 3.00 }, { z: -4.0, radius: 2.98 }, { z: -3.5, radius: 2.93 },
  { z: -3.0, radius: 2.86 }, { z: -2.5, radius: 2.80 }, { z: -2.0, radius: 2.70 },
  { z: -1.5, radius: 2.63 }, { z: -1.0, radius: 2.62 }, { z: -0.5, radius: 2.65 },
  { z: 0.0, radius: 2.66 }, { z: 0.5, radius: 2.64 }, { z: 1.0, radius: 2.41 },
  { z: 1.5, radius: 2.14 }, { z: 2.0, radius: 2.01 }, { z: 2.5, radius: 1.89 },
  { z: 3.0, radius: 1.79 }, { z: 3.5, radius: 1.69 }, { z: 4.0, radius: 1.58 },
  { z: 4.5, radius: 1.50 },
];

// 断面両側に長手のくぼみを作るため、外周断面を上下に離した円2つの和で近似する。
// 見た目の輪郭も同じ比率を使う。各0.5 m区間は太い側の径で覆い、区間間に接触の隙間を作らない。
export const COCKPIT_SECTION_INDENT_FRACTION = 0.14;
const COCKPIT_CONTACT_INTERVAL = 0.5;

// 船殻プロファイルを軸方向に線形補間して、その位置の最大半径を返す。
function cockpitRadiusAt(z: number): number {
  for (let index = 1; index < COCKPIT_HULL_PROFILE.length; index++) {
    const previous = COCKPIT_HULL_PROFILE[index - 1]!;
    const next = COCKPIT_HULL_PROFILE[index]!;
    if (z <= next.z) {
      const fraction = (z - previous.z) / (next.z - previous.z);
      return lerp(previous.radius, next.radius, fraction);
    }
  }
  return COCKPIT_HULL_PROFILE.at(-1)!.radius;
}

const COCKPIT_SOLID_PRIMITIVES: readonly LocalCappedCylinder[] = Array.from(
  { length: Math.round(9 / COCKPIT_CONTACT_INTERVAL) }, (_, index) => {
    const z0 = -4.5 + index * COCKPIT_CONTACT_INTERVAL;
    const z1 = z0 + COCKPIT_CONTACT_INTERVAL;
    const radius = Math.max(cockpitRadiusAt(z0), cockpitRadiusAt(z1));
    const sideOffset = radius * COCKPIT_SECTION_INDENT_FRACTION;
    const centerZ = (z0 + z1) / 2;
    return [-1, 1].map(sign => ({
      center: v3(0, sign * sideOffset, centerZ), axis: v3(0, 0, 1),
      halfLength: COCKPIT_CONTACT_INTERVAL / 2, radius: radius - sideOffset,
    }));
  },
).flat();

const definitions: readonly ShipModuleDefinition[] = [
  moduleDefinition('cockpit-standard', 'cockpit', 9, 100, 100, {}, 3, 'cockpit-standard', [], v3(),
    COCKPIT_SOLID_PRIMITIVES),
  tank('tank-3-main', 3, 'main', 80),
  tank('tank-6-main', 6, 'main', 160),
  tank('tank-12-main', 12, 'main', 320),
  tank('tank-3-rcs', 3, 'rcs', 80),
  tank('tank-6-rcs', 6, 'rcs', 160),
  tank('tank-12-rcs', 12, 'rcs', 320),
  // 既定戦闘船の能力・質量特性を固定する専用タンク。
  tank('tank-combat-main', 6, 'main', 1_000, 100, 0.6),
  // RCS の容量は持つが、推進剤質量は主タンク側の集計値に含まれる。
  tank('tank-combat-rcs', 3, 'rcs', 80, 25, 0, 'tank-3-rcs'),
  // 推力は 400 m/s² 級の手触りを保ち、消費率は有効排気速度が化学ロケット級(約4.4 km/s)に
  // なる値へ揃える。RCS の消費率はトルク基準で排気速度へ写像しないため据え置き。
  moduleDefinition('thruster-standard', 'thruster', 1, 80, 50, {
    thrust: 400_000, fuelConsumptionRate: 90,
  }),
  moduleDefinition('rcs-standard', 'rcs', 1, 50, 50, { torque: RCS_MODULE_TORQUE, fuelConsumptionRate: 1 }),
  moduleDefinition(
    'rcs-combat', 'rcs', 1, 50, 25, { torque: RCS_MODULE_TORQUE, fuelConsumptionRate: 1 }, 3, 'rcs-standard',
  ),
  moduleDefinition('weapon-gatling', 'weapon', 1, 80, 20, {
    weaponDamage: 1, fireRate: 1 / 0.06, muzzleVelocity: 1_000,
  }, 3, 'weapon-gatling', GATLING_MUZZLES, GATLING_FEED_PORT, undefined, {
    ejection: GATLING_EJECTION_PORT, linkExit: GATLING_LINK_EXIT_PORT,
  }),
  moduleDefinition('armor-standard', 'armor', 1, 100, 100, { armorReduction: 0.2 }),
  moduleDefinition('armor-combat', 'armor', 1, 370, 50, { armorReduction: 0.2 }),
  moduleDefinition('radiator-standard', 'radiator', 1, 50, 10, { radiationArea: 4.8 },
    3, 'radiator-standard', [], v3(), [DEPLOYABLE_MOUNT_PRIMITIVE]),
  moduleDefinition('solar-panel-standard', 'solar_panel', 1, 30, 5, { powerGeneration: 825 },
    3, 'solar-panel-standard', [], v3(), [DEPLOYABLE_MOUNT_PRIMITIVE]),
  moduleDefinition('booster-standard', 'booster', 6, 100, 200, {
    fuelCapacity: 800, fuelMassPerUnit: 1, thrust: 600_000, fuelConsumptionRate: 135,
  }),
  moduleDefinition('docking-port-standard', 'docking_port', 1, 50, 40, {}, 1.5,
    'docking-port-standard', [], v3(), [DOCK_MODULE_PRIMITIVE], undefined, 3),
  moduleDefinition('dock-standard', 'dock', 1, 50, 40, {}, 1.5,
    'dock-standard', [], v3(), [DOCK_MODULE_PRIMITIVE], undefined, 3),
  moduleDefinition('decoupler-standard', 'decoupler', 1, 50, 60),
];

export class ShipModuleCatalog {
  private readonly byId: ReadonlyMap<string, ShipModuleDefinition>;

  // items を id で引ける索引にする。id の重複はその場で失敗にする。
  public constructor(items: readonly ShipModuleDefinition[] = definitions) {
    const map = new Map<string, ShipModuleDefinition>();
    for (const item of items) {
      if (map.has(item.id)) throw new Error(`duplicate ship module definition: ${item.id}`);
      map.set(item.id, item);
    }
    this.byId = map;
  }

  public has(id: string): boolean {
    return this.byId.has(id);
  }

  // 定義を引く。未定義の id では null を返す。
  public get(id: string): ShipModuleDefinition | null {
    return this.byId.get(id) ?? null;
  }

  // 定義を引く。未定義の id はその場で失敗にする。
  public require(id: string): ShipModuleDefinition {
    const definition = this.get(id);
    if (definition === null) throw new Error(`unknown ship module definition: ${id}`);
    return definition;
  }

  public all(): readonly ShipModuleDefinition[] {
    return [...this.byId.values()];
  }
}

export const SHIP_MODULE_CATALOG = new ShipModuleCatalog();
