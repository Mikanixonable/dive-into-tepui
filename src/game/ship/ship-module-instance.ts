// モジュール定義から HP・温度・資源を持つ可変 instance を生成・複製する。可変な状態は
// instance 自身が所有し、外からは読み取りと所有者の命令(メソッド)だけが届く。
import type { ShipModuleDefinition, ShipModuleKind, FuelKind } from './ship-module-definition';
import { MAG_ROUNDS, START_SPARE_MAGS } from '../player/ammo-spec';
import { clamp, clamp01 } from '../../math/scalar';

// 全 kind 共通の状態。hp と temperature は読み取り面だけを公開し、変更は命令で行う。
abstract class ShipModuleInstanceBase<K extends ShipModuleKind> {
  private hpValue: number;
  private readonly temperatureValue: number; // K

  public constructor(
    public readonly id: string,
    public readonly definitionId: string,
    public readonly kind: K,
    hp: number,
    temperature: number,
  ) {
    this.hpValue = hp;
    this.temperatureValue = temperature;
  }

  public get hp(): number { return this.hpValue; }
  public get temperature(): number { return this.temperatureValue; }

  // 耐久値を 0..maxHp へ収めて設定する。hp は有限な値を受ける。
  public setHp(hp: number, maxHp: number): void {
    this.hpValue = clamp(hp, 0, maxHp);
  }

  // 軽減後の damage ぶん耐久値を削る。0 未満にはならない。
  public damage(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.hpValue = Math.max(0, this.hpValue - amount);
  }

  // 状態が独立した複製を返す。
  public abstract clone(): ShipModuleInstance;

  // 識別子だけを替えた、状態が独立した複製を返す。
  public abstract cloneWithId(id: string): ShipModuleInstance;
}

// kind 固有の可変状態を持たない module 群。

export class CockpitInstance extends ShipModuleInstanceBase<'cockpit'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'cockpit', hp, temperature);
  }

  public clone(): CockpitInstance { return this.copy(this.id); }
  public cloneWithId(id: string): CockpitInstance { return this.copy(id); }

  private copy(id: string): CockpitInstance {
    return new CockpitInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

class ThrusterInstance extends ShipModuleInstanceBase<'thruster'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'thruster', hp, temperature);
  }

  public clone(): ThrusterInstance { return this.copy(this.id); }
  public cloneWithId(id: string): ThrusterInstance { return this.copy(id); }

  private copy(id: string): ThrusterInstance {
    return new ThrusterInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

class RcsInstance extends ShipModuleInstanceBase<'rcs'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'rcs', hp, temperature);
  }

  public clone(): RcsInstance { return this.copy(this.id); }
  public cloneWithId(id: string): RcsInstance { return this.copy(id); }

  private copy(id: string): RcsInstance {
    return new RcsInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

class ArmorInstance extends ShipModuleInstanceBase<'armor'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'armor', hp, temperature);
  }

  public clone(): ArmorInstance { return this.copy(this.id); }
  public cloneWithId(id: string): ArmorInstance { return this.copy(id); }

  private copy(id: string): ArmorInstance {
    return new ArmorInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

class DockingPortInstance extends ShipModuleInstanceBase<'docking_port'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'docking_port', hp, temperature);
  }

  public clone(): DockingPortInstance { return this.copy(this.id); }
  public cloneWithId(id: string): DockingPortInstance { return this.copy(id); }

  private copy(id: string): DockingPortInstance {
    return new DockingPortInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

class DockInstance extends ShipModuleInstanceBase<'dock'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'dock', hp, temperature);
  }

  public clone(): DockInstance { return this.copy(this.id); }
  public cloneWithId(id: string): DockInstance { return this.copy(id); }

  private copy(id: string): DockInstance {
    return new DockInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

class DecouplerInstance extends ShipModuleInstanceBase<'decoupler'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number) {
    super(id, definitionId, 'decoupler', hp, temperature);
  }

  public clone(): DecouplerInstance { return this.copy(this.id); }
  public cloneWithId(id: string): DecouplerInstance { return this.copy(id); }

  private copy(id: string): DecouplerInstance {
    return new DecouplerInstance(id, this.definitionId, this.hp, this.temperature);
  }
}

// 燃料タンク。残量 fuel の消費と補給はこの instance の命令で行う。
export class TankInstance extends ShipModuleInstanceBase<'tank'> {
  private fuelValue: number;

  public constructor(
    id: string, definitionId: string, hp: number, temperature: number,
    public readonly fuelKind: FuelKind, fuel: number,
  ) {
    super(id, definitionId, 'tank', hp, temperature);
    this.fuelValue = fuel;
  }

  public get fuel(): number { return this.fuelValue; }

  // amount だけ消費し、実際に消費できた量を返す。
  public consumeFuel(amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const used = Math.min(this.fuelValue, amount);
    this.fuelValue -= used;
    return used;
  }

  // capacity まで amount だけ補給し、実際に入った量を返す。
  public refuel(capacity: number, amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const added = Math.max(0, Math.min(capacity - this.fuelValue, amount));
    this.fuelValue += added;
    return added;
  }

  public clone(): TankInstance { return this.copy(this.id); }
  public cloneWithId(id: string): TankInstance { return this.copy(id); }

  private copy(id: string): TankInstance {
    return new TankInstance(id, this.definitionId, this.hp, this.temperature, this.fuelKind, this.fuelValue);
  }
}

// 機関砲1門。弾薬は砲ごとに持つ(SPEC COMBAT.md「機関砲の数と弾薬の持ち主」)。rounds は装填中の
// マガジンの残弾、mags は予備マガジンの本数。
export class WeaponInstance extends ShipModuleInstanceBase<'weapon'> {
  private roundsValue: number;
  private magsValue: number;

  public constructor(
    id: string, definitionId: string, hp: number, temperature: number, rounds: number, mags: number,
  ) {
    super(id, definitionId, 'weapon', hp, temperature);
    this.roundsValue = rounds;
    this.magsValue = mags;
  }

  public get rounds(): number { return this.roundsValue; }
  public get mags(): number { return this.magsValue; }

  // 弾薬を置き換える。装填中の残弾は装弾数まで、予備は 0 以上の整数へ収める。有限な値を受ける。
  public setAmmo(rounds: number, mags: number): void {
    this.roundsValue = clamp(Math.floor(rounds), 0, MAG_ROUNDS);
    this.magsValue = Math.max(0, Math.floor(mags));
  }

  public clone(): WeaponInstance { return this.copy(this.id); }
  public cloneWithId(id: string): WeaponInstance { return this.copy(id); }

  private copy(id: string): WeaponInstance {
    return new WeaponInstance(
      id, this.definitionId, this.hp, this.temperature, this.roundsValue, this.magsValue,
    );
  }
}

// 展開量を持つ module。deployed は 0..1。
abstract class DeployableShipModuleInstance<K extends 'radiator' | 'solar_panel'>
  extends ShipModuleInstanceBase<K> {
  private deployedValue: number;

  public constructor(
    id: string, definitionId: string, kind: K, hp: number, temperature: number, deployed: number,
  ) {
    super(id, definitionId, kind, hp, temperature);
    this.deployedValue = deployed;
  }

  public get deployed(): number { return this.deployedValue; }

  // 展開量を 0..1 へ収めて設定する。有限な値を受ける。
  public setDeployment(deployed: number): void {
    this.deployedValue = clamp01(deployed);
  }
}

class RadiatorInstance extends DeployableShipModuleInstance<'radiator'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number, deployed: number) {
    super(id, definitionId, 'radiator', hp, temperature, deployed);
  }

  public clone(): RadiatorInstance { return this.copy(this.id); }
  public cloneWithId(id: string): RadiatorInstance { return this.copy(id); }

  private copy(id: string): RadiatorInstance {
    return new RadiatorInstance(id, this.definitionId, this.hp, this.temperature, this.deployed);
  }
}

class SolarPanelInstance extends DeployableShipModuleInstance<'solar_panel'> {
  public constructor(id: string, definitionId: string, hp: number, temperature: number, deployed: number) {
    super(id, definitionId, 'solar_panel', hp, temperature, deployed);
  }

  public clone(): SolarPanelInstance { return this.copy(this.id); }
  public cloneWithId(id: string): SolarPanelInstance { return this.copy(id); }

  private copy(id: string): SolarPanelInstance {
    return new SolarPanelInstance(id, this.definitionId, this.hp, this.temperature, this.deployed);
  }
}

// ブースター。燃料と点火状態を持ち、燃料切れ・損壊では点火できない。
class BoosterInstance extends ShipModuleInstanceBase<'booster'> {
  private fuelValue: number;
  private ignitedValue: boolean;

  public constructor(
    id: string, definitionId: string, hp: number, temperature: number, fuel: number, ignited: boolean,
  ) {
    super(id, definitionId, 'booster', hp, temperature);
    this.fuelValue = fuel;
    this.ignitedValue = ignited;
  }

  public get fuel(): number { return this.fuelValue; }
  public get ignited(): boolean { return this.ignitedValue; }

  // 点火状態を設定する。燃料切れ・損壊した module は常に OFF になる。
  public setIgnited(ignited: boolean): void {
    this.ignitedValue = ignited && this.fuelValue > 0 && this.hp > 0;
  }

  // 点火中なら amount だけ燃料を消費し、実際に消費した量を返す。尽きたら消火する。
  public consumeFuel(amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0 || this.hp <= 0 || !this.ignitedValue) return 0;
    const consumed = Math.min(this.fuelValue, amount);
    this.fuelValue -= consumed;
    if (this.fuelValue <= 0) this.ignitedValue = false;
    return consumed;
  }

  public clone(): BoosterInstance { return this.copy(this.id); }
  public cloneWithId(id: string): BoosterInstance { return this.copy(id); }

  private copy(id: string): BoosterInstance {
    return new BoosterInstance(
      id, this.definitionId, this.hp, this.temperature, this.fuelValue, this.ignitedValue,
    );
  }
}

export type ShipModuleInstance =
  | CockpitInstance | TankInstance | ThrusterInstance | RcsInstance | WeaponInstance | ArmorInstance
  | RadiatorInstance | SolarPanelInstance | BoosterInstance | DockingPortInstance | DockInstance
  | DecouplerInstance;

// 生成時に与える任意の保存 state。無い項目は kind ごとの初期値で補う。
export interface ShipModuleState {
  readonly hp?: number;
  readonly temperature?: number | null;
  readonly fuel?: number | null;
  readonly deployed?: number | null;
  readonly rounds?: number | null;
  readonly mags?: number | null;
  readonly fuelKind?: FuelKind | null;
  readonly ignited?: boolean | null;
}

let nextGeneratedId = 1;

function instanceId(): string {
  return `module-${nextGeneratedId++}`;
}

function normalizedHp(value: number | null, maxHp: number): number {
  return value !== null && Number.isFinite(value) ? clamp(value, 0, maxHp) : maxHp;
}

function normalizedFraction(value: number | null): number {
  return value !== null && Number.isFinite(value) ? clamp01(value) : 0;
}

// 0 以上 max 以下の整数。読めない値は fallback。
function normalizedCount(value: number | null, max: number, fallback: number): number {
  return value !== null && Number.isFinite(value) ? clamp(Math.floor(value), 0, max) : fallback;
}

function normalizedFuel(value: number | null, capacity: number): number {
  return value !== null && Number.isFinite(value) ? clamp(value, 0, capacity) : capacity;
}

// 定義と任意の保存 state から、assembly が所有する可変 instance を作る。
export function createShipModuleInstance(
  definition: ShipModuleDefinition, id = instanceId(), state: ShipModuleState = {},
): ShipModuleInstance {
  if (id.length === 0) throw new Error('ship module instance id must not be empty');
  const temperatureValue = state.temperature ?? null;
  const temperature = temperatureValue !== null && Number.isFinite(temperatureValue)
    ? Math.max(0, temperatureValue) : 255;
  const hp = normalizedHp(state.hp ?? null, definition.maxHp);
  switch (definition.kind) {
    case 'tank': {
      const fuelKind = definition.abilities.fuelKind;
      if (fuelKind === undefined) throw new Error(`tank definition ${definition.id} lacks fuelKind`);
      const capacity = definition.abilities.fuelCapacity ?? 0;
      return new TankInstance(
        id, definition.id, hp, temperature, fuelKind, normalizedFuel(state.fuel ?? null, capacity),
      );
    }
    case 'radiator':
      return new RadiatorInstance(id, definition.id, hp, temperature, normalizedFraction(state.deployed ?? null));
    case 'solar_panel':
      return new SolarPanelInstance(id, definition.id, hp, temperature, normalizedFraction(state.deployed ?? 1));
    case 'booster': {
      const capacity = definition.abilities.fuelCapacity ?? 0;
      return new BoosterInstance(
        id, definition.id, hp, temperature,
        normalizedFuel(state.fuel ?? null, capacity), state.ignited === true,
      );
    }
    // 弾薬の記録が無ければ開始時の積載で載る。
    case 'weapon': return new WeaponInstance(
      id, definition.id, hp, temperature,
      normalizedCount(state.rounds ?? null, MAG_ROUNDS, MAG_ROUNDS),
      normalizedCount(state.mags ?? null, Number.MAX_SAFE_INTEGER, START_SPARE_MAGS),
    );
    case 'cockpit': return new CockpitInstance(id, definition.id, hp, temperature);
    case 'thruster': return new ThrusterInstance(id, definition.id, hp, temperature);
    case 'rcs': return new RcsInstance(id, definition.id, hp, temperature);
    case 'armor': return new ArmorInstance(id, definition.id, hp, temperature);
    case 'docking_port': return new DockingPortInstance(id, definition.id, hp, temperature);
    case 'dock': return new DockInstance(id, definition.id, hp, temperature);
    case 'decoupler': return new DecouplerInstance(id, definition.id, hp, temperature);
  }
}

// split/clone 用に、可変 state が独立した instance を返す。
export function cloneShipModuleInstance(instance: ShipModuleInstance): ShipModuleInstance {
  return instance.clone();
}
