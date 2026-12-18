// Vec3 は不変。生成後に成分を書き換えてはならず、演算はすべて新しい Vec3 を返す。
// 参照を共有したまま中身を書き換えると、保持側が変化を検知できなくなるため、この不変性が
// 整合性の前提になっている。
import { randSym } from './random';

export type Vec3 = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
} & { readonly __tag: "Vec3" };

// 直列化した Vec3。JSON から読んだ値は型の札を持たないので、v3 を通して Vec3 へ戻す。
export interface SerializedVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

// Vec3 を構築する唯一の手段(オブジェクトリテラルを直接 Vec3 として扱わないこと)。
export function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z } as Vec3;
}

// a を新しいオブジェクトへ写して凍結する。入力側の後からの変更を受けない。
export function frozenVec(a: Vec3): Vec3 {
  return Object.freeze(v3(a.x, a.y, a.z));
}

// a + b
export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z } as Vec3;
}

// a - b
export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z } as Vec3;
}

// a を s 倍したベクトル
export function scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s } as Vec3;
}

// a + b * s
export function addScaled(a: Vec3, b: Vec3, s: number): Vec3 {
  return { x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s } as Vec3;
}

// 成分がすべて厳密に一致するか。近似ではなく「値が動いたか」を見るための判定。
export function sameVec(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

// 全成分が有限値(NaN / ±Infinity でない)か。
export function finiteVec(a: Vec3): boolean {
  return Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);
}

// 有限で、かつ長さがゼロでないベクトルか。正規化して方向として使えるかの判定。
export function finiteNonzeroVec(a: Vec3): boolean {
  const length = Math.hypot(a.x, a.y, a.z);
  return Number.isFinite(length) && length > 1e-12;
}

// 内積
export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

// 外積 a × b
export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  } as Vec3;
}

// 成分 (x, y, z) の長さの2乗。Vec3 を組まずに済む形で、lenSq と同じ2乗和。
export function lenSq3(x: number, y: number, z: number): number {
  return x * x + y * y + z * z;
}

// 成分 (x, y, z) の長さ。len と同じく2乗和の sqrt で、Math.hypot ではない
// (成分が大きいときの溢れ方も len と同じ)。
export function len3(x: number, y: number, z: number): number {
  return Math.sqrt(lenSq3(x, y, z));
}

// 長さの2乗
export function lenSq(a: Vec3): number {
  return lenSq3(a.x, a.y, a.z);
}

// 長さ
export function len(a: Vec3): number {
  return len3(a.x, a.y, a.z);
}

// 2点間の距離の2乗
export function distSq(a: Vec3, b: Vec3): number {
  return lenSq3(a.x - b.x, a.y - b.y, a.z - b.z);
}

// finiteNonzeroVec を満たす前提の単位化。hypot で割るので、成分が大きくても長さの
// 2乗が溢れない。ゼロ・非有限は前提外で、norm と違って守らない。
export function unitVec(a: Vec3): Vec3 {
  const length = Math.hypot(a.x, a.y, a.z);
  return v3(a.x / length, a.y / length, a.z / length);
}

// ゼロベクトル安全な正規化
export function norm(a: Vec3): Vec3 {
  const l = len(a);
  if (l < 1e-12) return { x: 0, y: 0, z: 0 } as Vec3;
  return scale(a, 1 / l);
}

// 各成分が [-amp, amp] の一様乱数ベクトル。rand は [0, 1) を返す生成器(既定 Math.random)。
export function randVec(amp: number, rand: () => number = Math.random): Vec3 {
  return v3(randSym(amp, rand), randSym(amp, rand), randSym(amp, rand));
}

// fwd に直交するランダム単位ベクトル。rand は [0, 1) を返す生成器(既定 Math.random)。
// 【前提条件】fwd は単位ベクトルであること。射影 r - fwd(r·fwd) は |fwd| = 1 を前提にしており、
// 大きなノルムのベクトル(位置ベクトル等)を渡すと第2項が支配的となって第1項が桁落ちし、直交どころか ±fwd 方向が
// 返る。
export function randPerp(fwd: Vec3, rand: () => number = Math.random): Vec3 {
  for (;;) {
    const r = randVec(1, rand);
    const p = projectOntoPlane(r, fwd);
    if (lenSq(p) > 1e-6) return norm(p);
  }
}

// v から法線方向の成分を抜き、法線に垂直な平面へ射影する。planeNormal は単位ベクトルであること。
export function projectOntoPlane(v: Vec3, planeNormal: Vec3): Vec3 {
  return sub(v, scale(planeNormal, dot(v, planeNormal)));
}

// ロドリゲスの回転公式: v を単位軸 axis まわりに angle 回転
export function rotateAxis(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = axis;
  const kxv = cross(k, v);
  const kdv = dot(k, v);
  // v' = v·cosθ + (k×v)·sinθ + k(k·v)(1-cosθ)
  return {
    x: v.x * c + kxv.x * s + k.x * kdv * (1 - c),
    y: v.y * c + kxv.y * s + k.y * kdv * (1 - c),
    z: v.z * c + kxv.z * s + k.z * kdv * (1 - c),
  } as Vec3;
}

