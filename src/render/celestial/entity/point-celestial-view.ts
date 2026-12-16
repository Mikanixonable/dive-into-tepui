// 遠くでは輝点として見える惑星の見た目。見かけ直径が閾値未満なら実体を隠し、天球殻上の
// 輝点スプライトへ切り替える。積雲の殻・オーロラ・同期軌道リングも持てる。
import * as THREE from 'three/webgpu';
import { clamp } from '../../../math/scalar';
import type { WebGPURenderer } from 'three/webgpu';
import { lambertSphereIrradiance } from '../../../physics/lambert-sphere';
import { CELESTIAL_SHELL_RADIUS, POINT_IMAGE_SIZE } from '../starfield';
import { Billboard } from '../../billboard';
import { createCelestialSurfaceFrame, type CelestialSurfaceLike } from '../celestial-surface';
import { writeBodyFromWorld } from '../body-frame';
import { DEFAULT_ALBEDO, rec709Luminance } from '../celestial-albedo';
import { irradianceAtDistance, scaledRadiantIntensity, SUN_IRRADIANCE_1AU } from '../../pipeline/sun-light';
import { norm, sub, v3, type Vec3 } from '../../../math/vec3';
import { SphereCelestialView } from './sphere-celestial-view';
import type { CelestialMotion } from '../../../physics/celestial-motion';
import type { FloatingOrigin } from '../../camera/floating-origin';
import type { CameraFrame } from '../../camera/camera-frame';
import type { CloudPresentation } from '../../earth-weather/cloud/cloud-presentation';
import type { Aurora } from '../aurora';
import type { GeostationaryOverlay } from './geostationary-overlay';
import type { GraphicsSettingsData } from '../../graphics-settings';
import type { LineOverlay } from '../line-overlay';
import type { MapOverlayLabel } from './celestial-view';
import type { ShadowCloud } from '../../pipeline/shadow/cloud-shadow-renderer';
import type { RenderStyle } from '../../render-style';
import type { RingMaterials } from '../ring';
import { cutoffRadius, type AtmosphereClouds, type AtmosphereOptics } from '../../atmosphere';
import type { DefinedCelestialBody, StellarLightSource } from './celestial-view';
import type { GpuTimingSink } from '../../gpu-timings';

// 太陽の視等級。ここから任意の視等級の放射照度が引ける。
const SUN_APPARENT_MAGNITUDE = -26.74;
// 肉眼限界の視等級と、そのとき輝点へ与える表示値。
const NAKED_EYE_LIMIT_MAGNITUDE = 6;
const NAKED_EYE_LIMIT_DISPLAY = 0.06;
// 視等級 m の放射照度 = 1 天文単位での太陽の放射照度 x 10^(-0.4(m - m_sun))。
const NAKED_EYE_LIMIT_IRRADIANCE = SUN_IRRADIANCE_1AU
  * 10 ** (-0.4 * (NAKED_EYE_LIMIT_MAGNITUDE - SUN_APPARENT_MAGNITUDE));
// 点光源の表示応答。肉眼限界の惑星をかろうじて見える表示値にする、全天体共通の目の応答。
const POINT_DISPLAY_GAIN = NAKED_EYE_LIMIT_DISPLAY / NAKED_EYE_LIMIT_IRRADIANCE;
// オーロラの明滅・波打ちが進む速さ [1/s]。
const AURORA_PHASE_RATE = 0.02;

const tmpPos = new THREE.Vector3();
const tmpToObserver = new THREE.Vector3();
const tmpSunDirection = new THREE.Vector3();
const tmpBodySpin = new THREE.Quaternion();

// 恒星から pos が受ける放射照度。恒星のない星系では、1AU の太陽光を使う。
function sunIrradianceAt(star: StellarLightSource | null, pos: Vec3, displayTime: number): number {
  if (star === null) return SUN_IRRADIANCE_1AU;
  const starPos = star.motion.stateAt(displayTime).r;
  const distance = Math.hypot(pos.x - starPos.x, pos.y - starPos.y, pos.z - starPos.z);
  return distance <= 0
    ? SUN_IRRADIANCE_1AU
    : irradianceAtDistance(scaledRadiantIntensity(star.motion.def.radiantIntensity), distance);
}

export class PointCelestialView extends SphereCelestialView {
  // 輝点スプライト。build で作る(グローテクスチャの生成が DOM を要する)。
  private billboard!: Billboard;
  // cloudShadowAt が呼ばれるたびに書き換えて返す、描画座標から天体固定の向きへの回転。
  private readonly bodyFromWorld = new THREE.Matrix4();
  // 表面へ渡すフレーム番号。
  private surfaceFrame = 0;

  // surface はマップビューで見せる実体。surfaceMarkings は模式図でだけ見せる天体固有の表面
  // ライン、auroras は極を囲むカーテン(層ごとに1枚)、mapOverlay はマップ専用の同期軌道リング、
  // cumulus は地表の上に浮く不透明な積雲の殻。持たない天体では null / 空。
  // nightObservation を立てた天体は、描画設定「夜側の観察」で強めた環境光を受ける観察球を
  // 差し出す(いまは地球だけ)。
  public constructor(
    surface: CelestialSurfaceLike,
    optics: AtmosphereOptics | null = null,
    surfaceMarkings: LineOverlay | null = null,
    private readonly auroras: readonly Aurora[] = [],
    private readonly mapOverlay: GeostationaryOverlay | null = null,
    private readonly cumulus: CloudPresentation | null = null,
    private readonly nightObservation = false,
  ) { super(surface, optics, surfaceMarkings); }

  public override get cloudPresentation(): CloudPresentation | null { return this.cumulus; }

  // 本体に加えて、積雲の殻・オーロラ・輝点ビルボード・同期軌道リングをシーンへ一度だけ登録する。
  public override build(motion: CelestialMotion, scene: THREE.Scene, ringMaterials: RingMaterials): void {
    // 輝点は単色(SPEC/RENDERING.md「画面上の大きさに基づく詳細度」節)。
    this.billboard = new Billboard(0xffffff, -9);
    super.build(motion, scene, ringMaterials);
    this.cumulus?.addTo(this.shapeGroup);
    for (const aurora of this.auroras) this.group.add(aurora.mesh);
    scene.add(this.billboard.mesh);
    this.mapOverlay?.build(scene);
  }

  // 実体を畳んだフレームは積雲の殻とオーロラも隠し、代わりに輝点だけを置く。
  protected override syncUnresolved(
    motion: CelestialMotion, pos: Vec3, displayTime: number, camera: CameraFrame,
    star: StellarLightSource | null,
  ): void {
    this.cumulus?.setCloudsEnabled(false);
    for (const aurora of this.auroras) aurora.mesh.visible = false;
    this.syncBillboard(
      camera.floatingOrigin.RtoThreeV3(pos), pos, motion.def.radius, displayTime, star,
      camera.camera.quaternion);
  }

  // 実体を描くフレームは、積雲の殻・オーロラ・表面のフレーム値を同期して輝点を隠す。
  protected override syncResolved(
    motion: CelestialMotion, apparentDiameterPx: number, displayTime: number, nowMs: number,
    camera: CameraFrame,
    star: StellarLightSource | null, graphics: GraphicsSettingsData, style: RenderStyle,
  ): void {
    // 雲。
    this.cumulus?.syncGraphics(graphics, apparentDiameterPx);
    if (graphics.clouds) {
      this.cumulus?.aimFrom(camera.camera.position, this.group.position, this.group.quaternion, this.axes);
    }
    // 天体固定の太陽方向。オーロラの昼夜の変調と、生成系の雲が立てる日射加熱の地方時に使う。
    const sunDirection = this.bodyFixedSunDirection(motion, star, displayTime);
    this.cumulus?.setSolarLongitude(sunDirection === null ? null : Math.atan2(sunDirection.x, sunDirection.z));
    // オーロラと表面のフレーム値。
    this.syncAuroras(sunDirection, displayTime, graphics.aurora);
    this.surface.syncFrame(createCelestialSurfaceFrame(
      camera.camera,
      this.group.position,
      this.group.quaternion,
      this.axes,
      this.surfaceFrame++,
      nowMs,
      style,
      graphics.textureResolution,
    ));
    this.billboard.hide();
  }

  // 影パスへ渡す雲の影の源。本体と雲を描いているフレームでだけ返す。返す bodyFromWorld は
  // 使い回しの実体で、次の呼び出しで書き換わる。
  public override cloudShadowAt(
    motion: DefinedCelestialBody, fo: FloatingOrigin, displayTime: number,
  ): ShadowCloud | null {
    if (this.cumulus === null || !this.cumulus.cloudsVisible) return null;
    // 表示時刻の、描画座標から天体固定の向きへの回転。
    writeBodyFromWorld(this.bodyFromWorld, motion, displayTime);
    return {
      center: fo.RtoThreeV3(motion.stateAt(displayTime).r),
      surfaceRadius: motion.def.radius,
      axes: this.axes,
      bodyFromWorld: this.bodyFromWorld,
      cloud: this.cumulus.renderInput,
    };
  }

  // 大気の散乱へ立てる雲。本体と雲を描いているフレームでだけ返す。姿勢の行列は毎回新しく作る
  // — 描画時まで読まれるので、cloudShadowAt の使い回しの実体では同期中に書き換わる。
  public override atmosphereCloudsAt(
    motion: DefinedCelestialBody, displayTime: number,
  ): AtmosphereClouds | null {
    if (this.cumulus === null || !this.cumulus.cloudsVisible) return null;
    return {
      cloud: this.cumulus.renderInput,
      bodyFromWorld: writeBodyFromWorld(new THREE.Matrix4(), motion, displayTime),
      cumulusVisible: this.cumulus.cumulusVisible,
      cirrusVisible: this.cumulus.cirrusVisible,
    };
  }

  // 「夜側の観察」の強めた環境光を届ける球。対象に挙げた天体だけが返す — 半径は大気の裾の
  // 球で、地表・雲の殻・大気の中の艦をすべて含む。大気を持たない天体では表面の球。
  public override nightObservationRadius(motion: DefinedCelestialBody): number | null {
    if (!this.nightObservation) return null;
    const optics = this.atmosphereOptics;
    return optics === null ? motion.def.radius : cutoffRadius(optics, motion.def.radius);
  }

  // 物理球として厚い雲か薄い雲を描くフレームの場だけを、表示時刻へ焼く。
  public override bakeClouds(
    renderer: WebGPURenderer, displayTime: number, simSpeed: number, gpu?: GpuTimingSink,
  ): void {
    if (!this.cumulus?.cloudsVisible) return;
    this.cumulus.bake(renderer, displayTime, simSpeed, gpu);
  }

  // マップ専用の同期軌道リングを、この1フレームの表示状態へ同期し、高度ラベルを返す。
  public override syncMapOverlay(
    motion: CelestialMotion, displayTime: number, camera: CameraFrame, visible: boolean,
  ): MapOverlayLabel | null {
    return this.mapOverlay?.sync(motion, displayTime, camera, visible) ?? null;
  }

  // オーロラの波打ち・明滅を表示時刻へ進め、昼夜の変調を太陽の向きへ合わせる。
  private syncAuroras(
    sunDirection: Vec3 | null, displayTime: number, visible: boolean,
  ): void {
    const phase = displayTime * AURORA_PHASE_RATE;
    for (const aurora of this.auroras) {
      aurora.mesh.visible = visible;
      if (visible) aurora.sync(phase, sunDirection);
    }
  }

  // 天体固定で見た太陽の単位方向。**group の姿勢の逆で回す** — オーロラのメッシュは group の
  // 子なので、同じ系で測らないと昼夜の境が自転と一緒に回る。恒星の無い星系では null。
  private bodyFixedSunDirection(
    motion: CelestialMotion, star: StellarLightSource | null, displayTime: number,
  ): Vec3 | null {
    if (star === null) return null;
    const pos = motion.stateAt(displayTime).r;
    const starPos = star.motion.stateAt(displayTime).r;
    tmpSunDirection.set(starPos.x - pos.x, starPos.y - pos.y, starPos.z - pos.z);
    if (tmpSunDirection.lengthSq() === 0) return null;
    tmpSunDirection.normalize().applyQuaternion(tmpBodySpin.copy(this.group.quaternion).invert());
    return v3(tmpSunDirection.x, tmpSunDirection.y, tmpSunDirection.z);
  }

  // 星殻上に、描画座標 p の方向だけを反映した輝点を置く。明るさは「いま観測者へ届く光の量」
  // — ランバート球として引いた放射照度に、点光源の表示応答を掛けたもの。
  private syncBillboard(
    p: THREE.Vector3, pos: Vec3, radius: number, displayTime: number, star: StellarLightSource | null,
    cameraQuaternion: THREE.Quaternion,
  ): void {
    const observerDistance = p.length();
    const sunDir = star === null ? v3(1, 0, 0) : norm(sub(star.motion.stateAt(displayTime).r, pos));
    // 位相角は天体から見た恒星方向と観測者方向(-p̂)の成す角。描画座標は ECI の平行移動なので、
    // ECI の sunDir と描画座標の p̂ の向きを混ぜてよい。
    tmpToObserver.copy(p).negate().normalize();
    const cosPhase = clamp(sunDir.x * tmpToObserver.x + sunDir.y * tmpToObserver.y + sunDir.z * tmpToObserver.z, -1, 1);
    const irradiance = lambertSphereIrradiance(
      this.surface.photometry?.bondAlbedo ?? rec709Luminance(DEFAULT_ALBEDO),
      sunIrradianceAt(star, pos, displayTime), radius, observerDistance, Math.acos(cosPhase),
    );
    this.billboard.sync(
      tmpPos.copy(p).setLength(CELESTIAL_SHELL_RADIUS), POINT_IMAGE_SIZE,
      irradiance * POINT_DISPLAY_GAIN, cameraQuaternion,
    );
  }

  // 本体に加えて、積雲の殻・オーロラ・同期軌道リング・輝点ビルボードを解放する。
  protected override disposeContents(): void {
    super.disposeContents();
    this.cumulus?.dispose();
    for (const aurora of this.auroras) aurora.dispose();
    this.mapOverlay?.dispose();
    this.billboard.mesh.removeFromParent();
    this.billboard.dispose();
  }
}
