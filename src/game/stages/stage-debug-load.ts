// デバッグ用ステージ: 破片を多数配置し、積分するエンティティ数の高負荷を常時再現する。
import { Stage, STORY_EPOCH } from './stage';
import type { SerializedStage, StageDeps } from './stage-types';
import {
  DebrisPiece, DESTROY_FRAG_SIZE_MAX, DESTROY_FRAG_SIZE_MIN,
} from '../dynamic/entity/debris-piece';
import { acosClamped } from '../../math/angle';
import { randomQuat } from '../../math/quat';
import { kinematicState } from '../../physics/kinematic-state';
import { mulberry32, randSym } from '../../math/random';
import { add, v3, type Vec3 } from '../../math/vec3';
import { MAG_ROUNDS } from '../player/ammo-spec';
import { FREE_PLAY_STAGE_RULES } from './stage-rules';
import type { SimSpeedManager } from '../dynamic/sim-speed-manager';

// 破片は衛星の破壊直後の雲を想定し、自機の周囲に留める。
const DEBRIS_COUNT = 500;
const DEBRIS_MAX_DIST = 250000; // [m]
const PLACEMENT_MIN_DIST = 5000; // 自機からの配置距離下限 [m]
const RNG_SEED = 20260810;

export class StageDebugLoad extends Stage {
  public static readonly stageRules = FREE_PLAY_STAGE_RULES;
  public static readonly id = 'debug-load' as const;
  public static readonly epoch = STORY_EPOCH;
  public static readonly selectLabel = 'DEBUG(高負荷)';
  public static readonly selectSub = '【デバッグ】破片を多数配置し積分を高負荷にする・撃破しても終了しない';
  public static readonly hiddenFromSelect = true;
  // 撃破しても決着しない(GAME.md 2.7)。解放の記録も読まない。
  public static readonly judgesOutcome = false;

  // 自機を置き、破片を自機の周囲へ散らして始める。
  public static create(...deps: StageDeps): StageDebugLoad {
    const stage = new StageDebugLoad(deps);
    const player = stage.addPlayer({ ammo: { mags: 20, rounds: MAG_ROUNDS } });
    // 固定の種で、毎回同じ配置にする。破片は自機と同じ速度で置く
    const rand = mulberry32(RNG_SEED);
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const offset = randomOffset(rand, DEBRIS_MAX_DIST);
      const state = kinematicState<'eci'>(
        player.motion.state.t, add(player.motion.state.r, offset), player.motion.state.v,
      );
      const size = DESTROY_FRAG_SIZE_MIN + rand() * (DESTROY_FRAG_SIZE_MAX - DESTROY_FRAG_SIZE_MIN);
      const att = { q: randomQuat(rand), w: v3(0, 0, 0), inertia: v3(1, 1, 1) };
      stage._dynamicSystem.add(DebrisPiece.create(
        state, { kind: 'fragment', accent: 0x888888, size }, att,
        stage._dynamicSystem.idAllocators, undefined, stage._scene,
      ));
    }
    stage.composeBriefing();
    return stage;
  }

  // 直列化した形から復元する。
  public static deserialize(serialized: SerializedStage | null, ...deps: StageDeps): StageDebugLoad {
    return new StageDebugLoad(deps, ...Stage.deserializeCommonState(serialized, deps, StageDebugLoad.stageRules));
  }

  // ステージ開始時に出すブリーフィングの本文(HTML)。
  protected briefingHtml(): string {
    return `<b>高負荷デバッグステージ</b><br>破片 ${DEBRIS_COUNT} 個を配置`;
  }

  // 補給を1フレーム分進める。自艦がいなければ何もしない。
  public update(_dt: number, simTime: number, simSpeed: SimSpeedManager): void {
    const player = this.ship;
    if (!player) return;
    this.logistics.updateLogistics(simTime, player, simSpeed);
  }

  // 検証を継続できるよう、勝敗を発生させない。
  protected checkWin(): boolean {
    return false;
  }
}

// 自機からの距離が [PLACEMENT_MIN_DIST, maxDist] に収まるランダムな相対位置を、
// その球殻内で密度が一様になるように返す。
function randomOffset(rand: () => number, maxDist: number): Vec3 {
  const min3 = PLACEMENT_MIN_DIST ** 3;
  const dist = Math.cbrt(min3 + rand() * (maxDist ** 3 - min3));
  const theta = rand() * Math.PI * 2;
  const phi = acosClamped(randSym(1, rand));
  return v3(dist * Math.sin(phi) * Math.cos(theta), dist * Math.sin(phi) * Math.sin(theta), dist * Math.cos(phi));
}
