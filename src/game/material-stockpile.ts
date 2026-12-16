// 備蓄 — 拠点(基地)ごとの素材の蓄え。スロット単位の記録の形と、ラン内の作業写し。
// import を持たない葉モジュール。

// スロット単位の備蓄の記録。拠点 id → 備蓄量 [kg]。
export type StockpileRecord = Readonly<Record<string, number>>;

// ラン内の備蓄の作業写しの面。
export interface MaterialStockpiles {
  // baseId の拠点の備蓄量 [kg]。記録の無い拠点は 0。
  amountOf(baseId: string): number;
  // baseId の拠点の備蓄へ amount [kg] を足す。0 未満にはならない。
  deposit(baseId: string, amount: number): void;
  // baseId の拠点の備蓄から amount [kg] だけ引き出す。残高でクランプし、
  // 実際に引き出した量を返す。0 になった備蓄は記録から消える。
  withdraw(baseId: string, amount: number): number;
}

// 備蓄の記録の形を検証する。拠点 id ごとの、有限な非負数だけを通し、壊れた項目は外す。
export function sanitizeStockpileRecord(value: unknown): StockpileRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const record: Record<string, number> = {};
  for (const [baseId, amount] of Object.entries(value as Record<string, unknown>)) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) continue;
    record[baseId] = amount;
  }
  return record;
}

// 備蓄の増減の出来事。RunEventBody のうち備蓄に関わる 2 種だけの読み口。
// materialStockpiled は備蓄への預け入れ、materialStockpileSpent は修理・建造の支払い。
export type StockpileEvent =
  | { readonly kind: 'materialStockpiled'; readonly baseId: string; readonly amount: number }
  | { readonly kind: 'materialStockpileSpent'; readonly baseId: string; readonly amount: number };

// 備蓄の記録へ、直近の出来事の増減を写す。支出は残高でクランプし、0 になった備蓄は
// 記録から消える。元の記録は変えず、新しい記録を返す。
export function applyStockpileEvents(
  record: StockpileRecord,
  events: readonly StockpileEvent[],
): StockpileRecord {
  const next: Record<string, number> = { ...record };
  for (const event of events) {
    if (!Number.isFinite(event.amount) || event.amount <= 0) continue;
    if (event.kind === 'materialStockpiled') {
      next[event.baseId] = (next[event.baseId] ?? 0) + event.amount;
    } else {
      const remaining = (next[event.baseId] ?? 0) - event.amount;
      if (remaining <= 0) delete next[event.baseId];
      else next[event.baseId] = remaining;
    }
  }
  return next;
}

// ラン内の備蓄の作業写し。初期記録から組む。
export class RunMaterialStockpiles implements MaterialStockpiles {
  private readonly amounts = new Map<string, number>();

  public constructor(initial: StockpileRecord = {}) {
    for (const [baseId, amount] of Object.entries(initial)) {
      if (Number.isFinite(amount) && amount > 0) this.amounts.set(baseId, amount);
    }
  }

  public amountOf(baseId: string): number {
    return this.amounts.get(baseId) ?? 0;
  }

  public deposit(baseId: string, amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.amounts.set(baseId, (this.amounts.get(baseId) ?? 0) + amount);
  }

  public withdraw(baseId: string, amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const available = this.amounts.get(baseId) ?? 0;
    const spent = Math.min(available, amount);
    if (spent <= 0) return 0;
    if (spent >= available) this.amounts.delete(baseId);
    else this.amounts.set(baseId, available - spent);
    return spent;
  }
}
