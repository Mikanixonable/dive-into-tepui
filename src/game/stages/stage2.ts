// Stage 2: 近傍の色分けクラスタを制限時間内に何機撃墜できるかのスコアアタック。タイムアップで終了。
import { Stage, STORY_EPOCH } from './stage';
import {
  summaryHtml, type CommonStageState, type SerializedStage, type StageDeps,
} from './stage-types';
import { KEY_MAPPING as K } from '../../input-devices/key-mapping';
import { generateCluster, STAGE2_PER_GROUP, STAGE2_MAX_RANGE, COLOR_STAGE2_GROUP_ACCENTS } from './stage2-cluster';
import { ScoreAttackTimer, type SerializedScoreAttackTimer } from './stage-utils/score-attack-timer';
import type { SimSpeedManager } from '../dynamic/sim-speed-manager';

// 制限時間 [実秒]。
const STAGE2_TIME_LIMIT = 120;
const STAGE2_LOGISTICS_INITIAL_AMMO = 4; // 開始時に浮かべておく補給の数
const STAGE2_LOGISTICS_MIN_DIST = 75; // 補給の配置距離 [m](自機から)
const STAGE2_LOGISTICS_MAX_DIST = 225;

// 制限時間を分単位で表す。
const stage2TimeLimitMinutes = (): number => Math.floor(STAGE2_TIME_LIMIT / 60);

interface SerializedStage2 extends SerializedStage {
  readonly timeLeft: SerializedScoreAttackTimer;
}

export class Stage2 extends Stage {
  public static readonly id = '2' as const;
  public static readonly epoch = STORY_EPOCH;
  public static readonly selectLabel = 'stage 2';
  public static readonly selectSub =
    `【近接戦闘訓練】 常時選択可。${STAGE2_MAX_RANGE / 1000}km以内に色分けされた敵集団 ` +
    `約${STAGE2_PER_GROUP * COLOR_STAGE2_GROUP_ACCENTS.length}機、` +
    `制限時間${stage2TimeLimitMinutes()}分の撃墜数スコアアタック`;
  public static readonly selectKey = 'Digit2';

  // 制限時間のタイマーと共通の状態から組む。省いたタイマーは制限時間いっぱいから始まる。
  private constructor(
    deps: StageDeps,
    private readonly timer = new ScoreAttackTimer(STAGE2_TIME_LIMIT),
    ...common: CommonStageState
  ) {
    super(deps, ...common);
  }

  // 弾薬ゼロの自機を置き、初期補給と敵クラスタを配置して始める。
  public static create(...deps: StageDeps): Stage2 {
    const stage = new Stage2(deps);
    // 弾切れの自機のまわりに補給を浮かべる
    const player = stage.addPlayer({ ammo: { mags: 0, rounds: 0 } });
    for (let i = 0; i < STAGE2_LOGISTICS_INITIAL_AMMO; i++) {
      stage.logistics.spawnForPlayer(player, STAGE2_LOGISTICS_MIN_DIST, STAGE2_LOGISTICS_MAX_DIST);
    }
    // 自機の近傍に色分けクラスタを置く
    const enemies = generateCluster(
      player.motion.state, stage._celestialSystem.celestialMotions,
      stage._scene, stage._dynamicSystem.idAllocators,
    );
    for (const enemy of enemies) stage.addEnemy(enemy);
    stage.composeBriefing();
    return stage;
  }

  // 直列化した形から復元する。
  public static deserialize(serialized: SerializedStage2 | null, ...deps: StageDeps): Stage2 {
    const timeLeft = serialized?.timeLeft;
    return new Stage2(
      deps,
      // null も欠けと同じく制限時間いっぱいから始める(既定引数は undefined でしか働かない)。
      timeLeft == null ? undefined : ScoreAttackTimer.deserialize(timeLeft),
      ...Stage.deserializeCommonState(serialized, deps, Stage2.stageRules),
    );
  }

  // ステージ開始時のブリーフィング文言を返す。
  protected briefingHtml(): string {
    return (
      `<b>訓練ステージ: 制限時間 ${stage2TimeLimitMinutes()}分で何機撃墜できるか</b><br>` +
      `周囲${STAGE2_MAX_RANGE / 1000}km以内の色分けされた集団を撃墜せよ — RCS の並進と回転の練習に最適<br>` +
      '補給マガジンが近くに浮いている — 弾切れ時は回収せよ<br>' +
      `[${K.help.label}] キーで操作方法を表示`
    );
  }

  // 補給と制限時間を1フレーム分進める。
  public update(dt: number, simTime: number, simSpeed: SimSpeedManager): void {
    const player = this.ship;
    if (!player) return;

    this.logistics.updateLogistics(simTime, player, simSpeed);

    // 残り時間が尽きたフレームで一度だけ決着させる
    const running = this.timer.timeLeft > 0;
    this.timer.update(dt);
    if (running && this.timer.timeLeft <= 0) {
      const stats = this.runStats;
      this.decide('timeup', {
        win: true, title: 'TIME UP', detailHtml: summaryHtml(stats), stats, lossCause: null,
      });
    }
  }

  // 撃破数では決着させず、制限時間切れを決着とする。
  protected checkWin(): boolean { return false; }
  protected onWin(): void { }

  // 残り時間を HUD 表示用の文字列で返す。
  protected hudSubStatus(): string {
    return `残り時間: ${Math.ceil(this.timer.timeLeft)}秒`;
  }

  // 共通の内訳へ残り時間を足して直列化する。
  public serialize(): SerializedStage2 {
    return { ...super.serialize(), timeLeft: this.timer.serialize() };
  }
}
