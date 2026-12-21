// 機関砲1門の弾薬の遷移。弾薬は武装モジュール(WeaponInstance)が持ち(SPEC COMBAT.md「機関砲の数と
// 弾薬の持ち主」)、ここはその消費・装填・補給の規則だけを、値を書き換えない遷移として書く。
import { MAG_ROUNDS } from './ammo-spec';

// 1門の弾薬。装填中のマガジンの残弾 rounds と予備マガジンの本数 mags。
export interface GunAmmo {
  readonly rounds: number;
  readonly mags: number;
}

// 艦の初期積載(1門ぶんの予備マガジン数・装填済み残弾数)。
export interface AmmoLoad { readonly mags: number; readonly rounds: number }

// 1発の弾の消費のしかた。マガジンを撃ち尽くして次を装填したら 'mag-reload'。
type RoundConsumption = 'normal' | 'mag-reload';

// 1発消費したあとの弾薬と、その消費のしかた。
export interface ConsumedRound {
  readonly ammo: GunAmmo;
  readonly consumption: RoundConsumption;
}

// 健全な砲を合わせた弾薬。capacity は装填中のマガジンの装弾数の合計。
export interface AmmoTotals {
  readonly rounds: number;
  readonly mags: number;
  readonly capacity: number;
}

// 装填中か予備に弾が残っているか。
export function hasAmmo(gun: GunAmmo): boolean {
  return gun.rounds > 0 || gun.mags > 0;
}

// load で置き換えた弾薬。整数でないか範囲を外れた数は 0 へ丸める。
export function loadAmmo(load: AmmoLoad): GunAmmo {
  return {
    rounds: countIn(load.rounds, MAG_ROUNDS),
    mags: countIn(load.mags, Number.MAX_SAFE_INTEGER),
  };
}

// 1発ぶん弾を消費したあとの弾薬。撃ち尽くしたマガジンの外枠は捨て、予備があれば次を継ぎ目なく
// 装填する。弾が無ければ null。
export function consumeRound(gun: GunAmmo): ConsumedRound | null {
  if (!hasAmmo(gun)) return null;
  const loaded = gun.rounds <= 0 ? loadSpare(gun) : gun;
  const rounds = loaded.rounds - 1;
  if (rounds > 0 || loaded.mags <= 0) {
    return { ammo: { rounds, mags: loaded.mags }, consumption: 'normal' };
  }
  return { ammo: loadSpare({ rounds, mags: loaded.mags }), consumption: 'mag-reload' };
}

// 予備があり装填中のマガジンに補充の余地があれば、マガジンを替えたあとの弾薬。替えないなら null。
export function swapMagazine(gun: GunAmmo): GunAmmo | null {
  if (gun.mags <= 0 || gun.rounds >= MAG_ROUNDS) return null;
  return loadSpare(gun);
}

// 補給の mags 本を、予備の最も少ない砲へ1本ずつ入れたあとの弾薬の並び。予備数が同じなら guns の
// 並びで先の砲へ入れ、装填中の残弾が 0 の砲へはそのまま装填する(SPEC COMBAT.md「補給」)。
export function supplyMagazines(guns: readonly GunAmmo[], mags: number): GunAmmo[] {
  const supplied = guns.map(gun => ({ rounds: gun.rounds, mags: gun.mags }));
  if (!Number.isFinite(mags)) return supplied;
  for (let i = 0; i < Math.floor(mags); i++) {
    // 予備の最も少ない砲を、並びの先を優先して選ぶ。
    let target = -1;
    for (let j = 0; j < supplied.length; j++) {
      if (target < 0 || supplied[j]!.mags < supplied[target]!.mags) target = j;
    }
    if (target < 0) break;
    const gun = supplied[target]!;
    supplied[target] = gun.rounds <= 0
      ? { rounds: MAG_ROUNDS, mags: gun.mags }
      : { rounds: gun.rounds, mags: gun.mags + 1 };
  }
  return supplied;
}

// guns を合わせた弾薬。
export function ammoTotals(guns: readonly GunAmmo[]): AmmoTotals {
  let rounds = 0, mags = 0;
  for (const gun of guns) {
    rounds += gun.rounds;
    mags += gun.mags;
  }
  return { rounds, mags, capacity: guns.length * MAG_ROUNDS };
}

// 予備のマガジンを1本装填したあとの弾薬。装填中のマガジンの残りは捨てる。
function loadSpare(gun: GunAmmo): GunAmmo {
  return { rounds: MAG_ROUNDS, mags: gun.mags - 1 };
}

// 0 以上 max 以下の整数ならその値、そうでなければ 0。
function countIn(value: number, max: number): number {
  return Number.isInteger(value) && value >= 0 && value <= max ? value : 0;
}
