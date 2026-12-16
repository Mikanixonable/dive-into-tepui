// 軌道上の補給物(接近した自艦が取り込む漂流物)と、その種別ごとの具象。
import { fmtDist } from '../../../hud-kit/format';
import { len, sub, v3, type SerializedVec3, type Vec3 } from '../../../math/vec3';
import { PickupView } from '../../../render/dynamic/entity/pickup-view';
import { MenuCommon, type MenuAction } from '../../menu-actions';
import { MARKER_PRIORITY } from '../../marker/marker-priority';
import { COLOR_MARKER_FUEL, COLOR_MARKER_MATERIAL, DIRECTION_GLYPH, ENTITY_GLYPH } from '../../marker/marker-identity';
import { orbitRows } from '../../pickable/orbit-rows';
import { DynamicEntity, type SerializedDynamicEntityFields } from './dynamic-entity';
import type { EntityIdAllocators } from './entity-id';
import type { EntityRegistry } from '../entity-registry';
import { PickupMotion, type PickupKind } from './pickup-motion';
import type * as THREE from 'three/webgpu';
import type { PropertyRow } from '../../../hud-kit/windows/property-window-content';
import { deserializeAttitude, type Attitude } from '../../../physics/attitude';
import { deserializeKinematicState, type KinematicState } from '../../../physics/kinematic-state';
import type { DynamicView } from '../../../render/dynamic/dynamic-view';
import type { DynamicMotionThermal } from '../dynamic-motion';
import type { CelestialBodies } from '../../celestial/celestial-bodies';
import type { ControlSelection } from '../../control-selection';
import type { MenuItem } from '../../../hud-kit/windows/context-menu';
import type { GroupedMarkerItem } from '../../marker/grouped-markers';
import type { MarkerVisibility } from '../../../marker-kit/marker-sink';
import type { PresentationStageAuthoring } from '../../presentation-ports';
import type { ObjectPickable } from '../../pickable/object-pickable';
import type { MapListSection, ObjectPickerGenre } from '../../pickable/pickable-listing';
import type { DynamicEntityKind } from './entity-kind';
import type { OrbitingObject } from './orbiting-object';

// 弾薬補給を取り込む、ゲームプレイ上の吸収判定の距離 [m]。
export const AMMO_PICKUP_RADIUS = 100;
// RCS 燃料補給を取り込む、ゲームプレイ上の吸収判定の距離 [m]。
export const RCS_FUEL_PICKUP_RADIUS = 100;
// 1 個の取り込みで増える RCS 燃料 [unit](燃料の質量換算は 1 unit = 1 kg)。
export const RCS_FUEL_PICKUP_AMOUNT = 1000;
// 1 個の取り込みで増える弾薬マガジン数。撃破ドロップ以外の補給はこの数を持つ。
export const AMMO_PICKUP_MAGS = 6;
// 素材ピックアップを取り込む、ゲームプレイ上の吸収判定の距離 [m]。弾薬補給と同じ。
export const MATERIAL_PICKUP_RADIUS = 100;

// 補給物に共通する直列化の項目。慣性は作る場所ごとに違い、種別からは決まらないので記録に持つ。
interface SerializedPickupFields extends SerializedDynamicEntityFields {
  readonly name: string;
  readonly inertia: SerializedVec3;
  readonly thermal: DynamicMotionThermal;
}

export interface SerializedAmmoPickup extends SerializedPickupFields {
  readonly kind: 'ammo';
  // 取り込みで増えるマガジン数。欠けた記録は AMMO_PICKUP_MAGS で読む。
  readonly mags?: number;
}

export interface SerializedRcsFuelPickup extends SerializedPickupFields {
  readonly kind: 'rcs-fuel';
}

export interface SerializedMaterialPickup extends SerializedPickupFields {
  readonly kind: 'material';
  // 持つ素材量 [kg]。欠けた記録は 0 で読む。
  readonly materialKg?: number;
}

type SerializedPickup = SerializedAmmoPickup | SerializedRcsFuelPickup | SerializedMaterialPickup;

// 補給物を置く運動状態と表示名。att を省くと既定の姿勢、thermal を省くと環境温度、name を省くと
// 種別の既定名で名乗り、id を省くと採番器が発番する。mass は素材ピックアップの持つ素材量 [kg]。
interface PickupPlacement {
  readonly state: KinematicState;
  readonly att?: Attitude;
  readonly thermal?: DynamicMotionThermal;
  readonly name?: string;
  readonly id?: string;
  readonly mass?: number;
}

// 直列化した補給物に共通する項目を、配置として読む。
function deserializePickupPlacement(serialized: SerializedPickup): PickupPlacement {
  const { inertia } = serialized;
  return {
    state: deserializeKinematicState(serialized),
    att: deserializeAttitude(serialized, v3(inertia.x, inertia.y, inertia.z)),
    thermal: serialized.thermal,
    name: serialized.name || undefined,
    id: serialized.id || undefined,
  };
}

// 軌道上補給物の基底クラス。配置、シリアライズ、画面マーカー、選択対象のメニュー・プロパティ表示を共通処理する。
// 補給種別や外観、回収判定距離などの個別仕様は派生クラスが実装する。
export abstract class Pickup extends DynamicEntity implements ObjectPickable {
  public static spawnGate(): null { return null; }

  public abstract override readonly mapKind: DynamicEntityKind;
  public override readonly pickable = true;

  // 画面マーカーの CSS クラス。
  protected abstract readonly markerClass: string;
  // 画面外方位マーカーの色。
  protected abstract readonly bearingColor: string;
  // 自艦がこの補給物を取り込める距離 [m]。
  protected abstract readonly pickupRadius: number;

  // placement に置き、表示名が与えられていなければ defaultName を用いる。id は採番器が割り当てた識別子。
  // pickupKind は接触の種別・マーカーキーの接頭辞・直列化の種別タグを兼ねる。alive は生死で、省くと
  // 生きた状態で始める。
  protected constructor(
    placement: PickupPlacement,
    view: DynamicView,
    id: string,
    defaultName: string,
    private readonly pickupKind: PickupKind,
    alive?: boolean,
  ) {
    super(
      () => new PickupMotion(
        placement.state, placement.att ?? null, pickupKind, placement.thermal, alive, placement.mass ?? 0,
      ),
      view, id,
    );
    this.setName(placement.name ?? defaultName);
  }

  // 直列化した形へ変換する。
  public override serialize(): SerializedPickup {
    const { inertia } = this.motion.att;
    return {
      ...this.serializeEntityFields(this.pickupKind),
      name: this.name,
      inertia: { x: inertia.x, y: inertia.y, z: inertia.z },
      thermal: this.motion.thermal,
    };
  }

  // 画面マーカーと被選択判定が同じ個体を指すためのキー。
  private get markerKey(): string { return `${this.pickupKind}-${this.id}`; }

  // 画面マーカーに出すこの補給物の項目。優先度は視点からの距離によらず固定。
  public markerItem(): GroupedMarkerItem {
    return {
      key: this.markerKey,
      kind: this.mapKind,
      cls: this.markerClass,
      sym: this.glyph,
      pos: this.motion.state.r,
      vel: this.motion.state.v,
      priority: MARKER_PRIORITY.AMMO,
      name: this.name,
      // 画面外では種別の色の三角で方位を指す。
      bearing: {
        cls: `${this.markerClass} mk-bearing-triangle`, sym: DIRECTION_GLYPH.bearing,
        color: this.bearingColor, visible: true, clustered: true,
      },
      markup: false,
    };
  }

  // 被選択物(ObjectPickable)としての振る舞い。
  public get gone(): boolean { return !this.motion.alive; }
  public get orbitState(): KinematicState { return this.motion.state; }
  public abstract readonly glyph: string;
  public readonly glyphSvg = null;
  public abstract readonly listSection: MapListSection;
  public abstract readonly pickerGenre: ObjectPickerGenre;
  public readonly hiddenBehindBodies = true;
  public readonly onlyInFocusedSystem = false;

  // 表示時刻の ECI 位置。予測が届かない時刻では null。
  public posAt(displayTime: number): Vec3 | null {
    return this.motion.stateAt(displayTime)?.r ?? null;
  }

  public shownOnMap(markers: MarkerVisibility): boolean { return markers.shows(this.markerKey); }

  // 自艦からの距離と回収圏内かどうか。自艦がいなければ空。
  public listDetail(
    _celestialBodies: CelestialBodies, viewer: OrbitingObject | null, displayTime: number,
  ): string {
    if (viewer === null) return '';
    const d = len(sub(this.posAt(displayTime) ?? this.motion.state.r, viewer.motion.state.r));
    return `${fmtDist(d)}${this.listCounted(viewer, displayTime) ? ' · 回収可能' : ''}`;
  }

  // 検索が照合する文字列。行の補助表示と同じ。
  public listSearchText(
    celestialBodies: CelestialBodies, viewer: OrbitingObject | null, displayTime: number,
  ): string {
    return this.listDetail(celestialBodies, viewer, displayTime);
  }

  // 自艦が回収圏内に入っているか。
  public listCounted(viewer: OrbitingObject | null, displayTime: number): boolean {
    if (viewer === null) return false;
    const d = len(sub(this.posAt(displayTime) ?? this.motion.state.r, viewer.motion.state.r));
    return d <= this.pickupRadius;
  }

  // 右クリックメニュー・プロパティウィンドウに出す操作項目。
  public menuItems(
    _celestialBodies: CelestialBodies, _viewer: OrbitingObject | null, navTargetId: string | null,
  ): readonly MenuItem<MenuAction>[] {
    return [
      MenuCommon.focus(),
      MenuCommon.target(navTargetId === this.id),
      MenuCommon.duplicate(),
      { label: '削除', act: 'delete' },
      MenuCommon.cancel(),
    ];
  }

  // menuItems が出した操作 act を実行する。
  public runMenu(
    act: MenuAction, _controlSelection: ControlSelection, authoring: PresentationStageAuthoring | null,
  ): void {
    if (act === 'delete') this.motion.kill();
    else if (act === 'duplicate') authoring?.openObjectPlacerForDuplicate(this.mapKind, this.motion.state);
  }

  // プロパティウィンドウに出す行。viewer が null なら距離の行を省く。
  public propertyRows(
    celestialBodies: CelestialBodies, viewer: OrbitingObject | null, simTime: number,
  ): readonly PropertyRow[] {
    const rows: PropertyRow[] = [];
    // 距離と回収圏の行。自艦が居るときだけ出す。
    if (viewer) {
      const distance = len(sub(this.motion.state.r, viewer.motion.state.r));
      rows.push({
        key: 'dist', label: '距離', value: fmtDist(distance),
        presentation: 'hero',
      });
      rows.push({
        key: 'recovery', label: 'RECOVERY',
        value: distance <= this.pickupRadius ? '回収可能' : '圏外',
        presentation: 'major',
      });
    }
    // 補給の中身の行(kind ごとの具象が組む)と、軌道の行。
    rows.push(...this.supplyRows().map((row) => ({
      ...row, presentation: row.presentation ?? 'major' as const,
    })));
    rows.push(...orbitRows(this, celestialBodies, simTime));
    return rows;
  }

  // プロパティウィンドウで距離と軌道要素のあいだに出す、補給の中身を示す行。
  protected supplyRows(): readonly PropertyRow[] {
    return [];
  }

  public readonly rename = null;
  public readonly onMapSelect = null;
  public readonly onMapFocus = null;
}

// 軌道上の弾薬補給(接近すると取り込んでベルトを延長できる)。
export class AmmoPickup extends Pickup {
  public static readonly kind = 'ammo';
  public override readonly mapKind: DynamicEntityKind = 'ammo';
  public override readonly glyph = ENTITY_GLYPH.ammo;
  public override readonly listSection: MapListSection = 'ammo';
  public override readonly pickerGenre: ObjectPickerGenre = '弾薬';
  protected override readonly markerClass = 'mk-ammo';
  protected override readonly bearingColor = 'var(--color-primary-hover)';
  protected override readonly pickupRadius = AMMO_PICKUP_RADIUS;

  // 取り込むと増えるマガジン数。
  public readonly mags: number;

  // 弾薬補給の見た目・既定名で組む。id は採番器が配った識別子、mags は取り込みで増えるマガジン数、alive は生死。
  private constructor(placement: PickupPlacement, scene: THREE.Scene, id: string, mags: number, alive?: boolean) {
    super(placement, new PickupView(scene, AmmoPickup.kind), id, '弾薬', AmmoPickup.kind, alive);
    this.mags = mags;
  }

  // placement に新しく置く。mags を省くと AMMO_PICKUP_MAGS を持つ。
  public static create(
    placement: PickupPlacement, scene: THREE.Scene, idAllocators: EntityIdAllocators, mags = AMMO_PICKUP_MAGS,
  ): AmmoPickup {
    return new AmmoPickup(placement, scene, idAllocators.ammoPickup.next(placement.id), mags);
  }

  // 直列化した弾薬補給を復元する。マガジン数の項目が無ければ AMMO_PICKUP_MAGS で読む。
  public static deserialize(
    serialized: SerializedAmmoPickup, registry: EntityRegistry, scene: THREE.Scene,
  ): AmmoPickup {
    const placement = deserializePickupPlacement(serialized);
    return new AmmoPickup(
      placement, scene, registry.idAllocators.ammoPickup.next(placement.id),
      serialized.mags ?? AMMO_PICKUP_MAGS, serialized.alive,
    );
  }

  // 直列化した形へ、マガジン数を足す。
  public override serialize(): SerializedAmmoPickup {
    return { ...super.serialize(), kind: AmmoPickup.kind, mags: this.mags };
  }
}

// 軌道上の RCS 燃料補給。接近すると燃料を艦のタンクへ移す。
export class RcsFuelPickup extends Pickup {
  public static readonly kind = 'rcs-fuel';
  public override readonly mapKind: DynamicEntityKind = 'fuel';
  public override readonly glyph = ENTITY_GLYPH.fuel;
  public override readonly listSection: MapListSection = 'fuel';
  public override readonly pickerGenre: ObjectPickerGenre = 'RCS燃料';
  protected override readonly markerClass = 'mk-fuel';
  protected override readonly bearingColor = COLOR_MARKER_FUEL;
  protected override readonly pickupRadius = RCS_FUEL_PICKUP_RADIUS;

  // RCS 燃料補給の見た目・既定名で組む。id は採番器が配った識別子、alive は生死。
  private constructor(placement: PickupPlacement, scene: THREE.Scene, id: string, alive?: boolean) {
    super(placement, new PickupView(scene, RcsFuelPickup.kind), id, 'RCS燃料', RcsFuelPickup.kind, alive);
  }

  // placement に新しく置く。
  public static create(
    placement: PickupPlacement, scene: THREE.Scene, idAllocators: EntityIdAllocators,
  ): RcsFuelPickup {
    return new RcsFuelPickup(placement, scene, idAllocators.rcsFuelPickup.next(placement.id));
  }

  // 直列化した RCS 燃料補給を復元する。
  public static deserialize(
    serialized: SerializedRcsFuelPickup, registry: EntityRegistry, scene: THREE.Scene,
  ): RcsFuelPickup {
    const placement = deserializePickupPlacement(serialized);
    return new RcsFuelPickup(
      placement, scene, registry.idAllocators.rcsFuelPickup.next(placement.id), serialized.alive,
    );
  }

  // 1 個の取り込みで増える燃料の量を示す行。
  protected override supplyRows(): readonly PropertyRow[] {
    return [{ key: 'amount', label: '補給量', value: `${RCS_FUEL_PICKUP_AMOUNT.toLocaleString()} kg` }];
  }
}

// 軌道上の素材ピックアップ。接近すると取り込んで自艦に積載される。質量は持つ素材量 [kg] に等しい。
export class MaterialPickup extends Pickup {
  public static readonly kind = 'material';
  public override readonly mapKind: DynamicEntityKind = 'material';
  public override readonly glyph = ENTITY_GLYPH.material;
  public override readonly listSection: MapListSection = 'material';
  public override readonly pickerGenre: ObjectPickerGenre = '素材';
  protected override readonly markerClass = 'mk-material';
  protected override readonly bearingColor = COLOR_MARKER_MATERIAL;
  protected override readonly pickupRadius = MATERIAL_PICKUP_RADIUS;

  // 持つ素材量 [kg]。運動の質量と等しい。
  public readonly materialKg: number;

  // 素材ピックアップの見た目・既定名で組む。id は採番器が配った識別子、alive は生死。
  private constructor(placement: PickupPlacement, scene: THREE.Scene, id: string, materialKg: number, alive?: boolean) {
    super(placement, new PickupView(scene, MaterialPickup.kind), id, '素材', MaterialPickup.kind, alive);
    this.materialKg = materialKg;
  }

  // placement に新しく置く。質量は持つ素材量に等しい。
  public static create(
    placement: PickupPlacement, scene: THREE.Scene, idAllocators: EntityIdAllocators, materialKg: number,
  ): MaterialPickup {
    return new MaterialPickup(
      { ...placement, mass: materialKg }, scene, idAllocators.materialPickup.next(placement.id), materialKg,
    );
  }

  // 直列化した素材ピックアップを復元する。素材量の項目が無ければ 0 で読む。
  public static deserialize(
    serialized: SerializedMaterialPickup, registry: EntityRegistry, scene: THREE.Scene,
  ): MaterialPickup {
    const placement = deserializePickupPlacement(serialized);
    return new MaterialPickup(
      { ...placement, mass: serialized.materialKg ?? 0 },
      scene, registry.idAllocators.materialPickup.next(placement.id),
      serialized.materialKg ?? 0, serialized.alive,
    );
  }

  // 直列化した形へ、素材量を足す。
  public override serialize(): SerializedMaterialPickup {
    return { ...super.serialize(), kind: MaterialPickup.kind, materialKg: this.materialKg };
  }

  // 1 個の取り込みで増える素材の量を示す行。
  protected override supplyRows(): readonly PropertyRow[] {
    return [{ key: 'amount', label: '素材量', value: `${this.materialKg.toLocaleString()} kg` }];
  }

  // 右クリックメニュー・プロパティウィンドウに出す操作項目。素材は手動配置の対象ではないので、
  // 複製は出さない。
  public override menuItems(
    _celestialBodies: CelestialBodies, _viewer: OrbitingObject | null, navTargetId: string | null,
  ): readonly MenuItem<MenuAction>[] {
    return [
      MenuCommon.focus(),
      MenuCommon.target(navTargetId === this.id),
      { label: '削除', act: 'delete' },
      MenuCommon.cancel(),
    ];
  }
}

// entity を弾薬補給へ絞り込む型ガード。
export function isAmmoPickup(entity: DynamicEntity): entity is AmmoPickup {
  return entity instanceof AmmoPickup;
}

// entity を RCS 燃料補給へ絞り込む型ガード。
export function isRcsFuelPickup(entity: DynamicEntity): entity is RcsFuelPickup {
  return entity instanceof RcsFuelPickup;
}

// entity を素材ピックアップへ絞り込む型ガード。
export function isMaterialPickup(entity: DynamicEntity): entity is MaterialPickup {
  return entity instanceof MaterialPickup;
}
