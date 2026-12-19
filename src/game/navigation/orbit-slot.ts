// 軌道標識: プレイヤーが配置する参照軌道(SPEC MAP.md「軌道標識」)。質量も当たり判定も持たず、
// 積分される物体でもない — 積み上げる状態は「どの参照軌道を指すか」の記述と名前だけで、
// 時刻 t の位置・速度は orbit-slot-state.ts が参照軌道の記述から決める。
import type { ReferenceOrbit } from '../../physics/reference-orbit';

// family 型だけを取り出す型(組み立て関数の返り値に使う)。
export type OrbitSlotFamilyOrbit = Extract<ReferenceOrbit, { readonly kind: 'family' }>;

// 軌道標識1件の直列化した形。orbit は参照軌道の記述(ReferenceOrbit)で、JSON の素の値だけで
// 組むので直列化された形としてもそのまま使う(ARCHITECTURE R12)。
export interface SerializedOrbitSlot {
  readonly id: string;
  readonly name: string;
  readonly orbit: ReferenceOrbit;
}

// 軌道標識1件。実体ではない — 運動も接触も持たず、保持するのは参照軌道の記述と名前だけ。
export class OrbitSlot {
  private slotName: string;

  public constructor(
    public readonly id: string,
    name: string,
    public readonly orbit: ReferenceOrbit,
  ) {
    this.slotName = name;
  }

  public get name(): string { return this.slotName; }

  // 表示名を差し替える。空欄は受け付けない(既定名は配置時に付く)。
  public rename(name: string): void {
    const trimmed = name.trim();
    if (trimmed === '') return;
    this.slotName = trimmed;
  }

  // 直列化した形へ畳む。
  public serialize(): SerializedOrbitSlot {
    return { id: this.id, name: this.slotName, orbit: this.orbit };
  }

  // 直列化した形から復元する。
  public static deserialize(serialized: SerializedOrbitSlot): OrbitSlot {
    return new OrbitSlot(serialized.id, serialized.name, serialized.orbit);
  }
}
