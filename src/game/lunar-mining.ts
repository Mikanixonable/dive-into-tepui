// 月面採掘 — 月補給拠点の設備として、シミュレーション時間あたり素材を備蓄へ加える。
// SPEC GAME.md §8.4。備蓄の作業写し・出来事・スロットへの書き戻しは material-stockpile.ts が持つ。
// import を持たない葉モジュール。

// 月補給拠点の基地の固定 id。再プレイを跨いで備蓄を引き継ぐためのもの。
export const MOON_DEPOT_BASE_ID = 'moon-depot-base';

// 採掘の速度 [素材/h]。シミュレーション時間あたり。
export const LUNAR_MINING_RATE_KG_PER_HOUR = 10;

// 採掘の出来事を1件にまとめる量 [kg]。この量に達するたび materialStockpiled を記録する。
export const LUNAR_MINING_EVENT_KG = 10;

// 採掘の進行。シミュレーション時刻の差から掘った量を積み、1 kg 単位で切り出して返す。
// 端数は次へ持ち越し、出来事として記録していないぶんもここで数える。
export class LunarMining {
  private lastSimTime: number | null = null;
  private pendingKg = 0;
  private unrecordedKg = 0;

  // simTime [s] まで採掘を進め、今回新たに備蓄へ入れる素材 [kg] を返す。
  // 初回は基準だけを定めて 0 を返す。時刻が進まない・戻るときは進めない。
  public advanceTo(simTime: number): number {
    if (this.lastSimTime === null) {
      this.lastSimTime = simTime;
      return 0;
    }
    const elapsedSec = simTime - this.lastSimTime;
    this.lastSimTime = simTime;
    if (!(elapsedSec > 0)) return 0;
    this.pendingKg += (elapsedSec / 3600) * LUNAR_MINING_RATE_KG_PER_HOUR;
    const wholeKg = Math.floor(this.pendingKg);
    if (wholeKg <= 0) return 0;
    this.pendingKg -= wholeKg;
    this.unrecordedKg += wholeKg;
    return wholeKg;
  }

  // 出来事として記録する素材 [kg] を取り出す。まとめる量に満たなければ 0。
  public takeRecordKg(): number {
    if (this.unrecordedKg < LUNAR_MINING_EVENT_KG) return 0;
    const recordKg = this.unrecordedKg;
    this.unrecordedKg = 0;
    return recordKg;
  }

  // 出来事として未記録の素材 [kg] を、まとめる量に満たなくても取り出す。ラン決着時の
  // フラッシュ用。取り出したら 0 に戻る。1 kg 未満の端数は pendingKg に残り、
  // ここでは取り出さない。
  public takeUnrecordedKg(): number {
    const recordKg = this.unrecordedKg;
    this.unrecordedKg = 0;
    return recordKg;
  }
}
