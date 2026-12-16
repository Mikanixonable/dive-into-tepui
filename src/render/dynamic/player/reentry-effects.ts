// 再突入時に機首前方へ出るプラズマ状の燃焼エフェクト。動圧から発光の強さと大きさを求め、
// 対気速度方向の前方へ置く発光ビルボード2枚(コア+アウター)を所有する。
import type * as THREE from 'three/webgpu';
import { addScaled, lenSq, norm } from '../../../math/vec3';
import type { Vec3 } from '../../../math/vec3';
import { clamp01 } from '../../../math/scalar';
import type { KinematicState } from '../../../physics/kinematic-state';
import { Billboard } from '../../billboard';
import type { FloatingOrigin } from '../../camera/floating-origin';

const REENTRY_GLOW_MIN_Q = 200; // 燃焼エフェクトが出始める動圧 [Pa]
const REENTRY_GLOW_FULL_Q = 2e4; // 燃焼エフェクトが最大強度になる動圧 [Pa]

const REENTRY_CORE_COLOR = 0xfff2d9;
const REENTRY_OUTER_COLOR = 0xff7a1f;
// 強度 0..1 に対する基準サイズ [m] と、コア・アウターの倍率・機首前方へのずらし量 [m]。
const REENTRY_SIZE_MIN = 1.5;
const REENTRY_SIZE_SPAN = 3.5;
const REENTRY_CORE_SIZE_RATIO = 1.4;
const REENTRY_OUTER_SIZE_RATIO = 3.2;
const REENTRY_CORE_OFFSET = 3.0;
const REENTRY_OUTER_OFFSET = 5.5;
// TODO: 明るさは 1 天文単位を基準にした目盛りへ手で置いた表示値。ボリュームレンダリングで放射量として組み直す。
const REENTRY_CORE_BRIGHTNESS = 0.75;
const REENTRY_OUTER_BRIGHTNESS = 0.35;

export class ReentryEffects {
  private readonly core = new Billboard(REENTRY_CORE_COLOR);
  private readonly outer = new Billboard(REENTRY_OUTER_COLOR);

  // core/outer ビルボードを scene に登録する。
  public constructor(scene: THREE.Scene) {
    scene.add(this.core.mesh);
    scene.add(this.outer.mesh);
  }

  // 燃焼の表示を qdyn(動圧 [Pa])に応じた強度で対気速度方向前方に同期する。state は機体を置く
  // 表示時刻の運動状態で、引けないフレームは null。visible=false・強度 0・無速度では隠す。
  public sync(
    fo: FloatingOrigin, state: KinematicState | null, qdyn: number, airspeed: Vec3 | null,
    visible: boolean, cameraQuat: THREE.Quaternion,
  ): void {
    const t = (qdyn - REENTRY_GLOW_MIN_Q) / (REENTRY_GLOW_FULL_Q - REENTRY_GLOW_MIN_Q);
    const intensity = clamp01(t);
    if (state === null || airspeed === null || !visible || intensity <= 0 || lenSq(airspeed) <= 1e-6) {
      this.core.hide();
      this.outer.hide();
      return;
    }
    // 対気速度を再突入の前方軸として、2枚の発光板を機体前方へ置く。
    const dir = norm(airspeed);
    const sc = REENTRY_SIZE_MIN + REENTRY_SIZE_SPAN * intensity;
    this.core.sync(fo.RtoThreeV3(addScaled(state.r, dir, REENTRY_CORE_OFFSET)),
      sc * REENTRY_CORE_SIZE_RATIO, REENTRY_CORE_BRIGHTNESS * intensity, cameraQuat);
    this.outer.sync(fo.RtoThreeV3(addScaled(state.r, dir, REENTRY_OUTER_OFFSET)),
      sc * REENTRY_OUTER_SIZE_RATIO, REENTRY_OUTER_BRIGHTNESS * intensity, cameraQuat);
  }

  // core/outer ビルボードを scene から取り除き解放する。
  public dispose(scene: THREE.Scene): void {
    scene.remove(this.core.mesh, this.outer.mesh);
    this.core.dispose();
    this.outer.dispose();
  }
}
