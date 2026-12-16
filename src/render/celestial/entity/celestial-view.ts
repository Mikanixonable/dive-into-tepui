// 天体1体の3D表示資源を所有し、毎フレーム渡される運動と表示設定を描画座標へ同期する。
import * as THREE from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import type { GpuTimingSink } from '../../gpu-timings';
import type { CelestialMotion } from '../../../physics/celestial-motion';
import {
  shapeSpheroidRadii, type CelestialBodyDef, type RingSystemDef, type StarCelestialBody,
} from '../../../physics/celestial-body-def';
import { orbitalElementsOf } from '../../../physics/elements';
import { len, sub, type Vec3 } from '../../../math/vec3';
import { clamp01 } from '../../../math/scalar';
import type { FloatingOrigin } from '../../camera/floating-origin';
import type { CameraFrame } from '../../camera/camera-frame';
import type { GraphicsSettingsData } from '../../graphics-settings';
import type { RenderStyle } from '../../render-style';
import type { RingMaterials } from '../ring';
import type { Albedo } from '../celestial-albedo';
import type { CelestialSurfaceDiagnostics, LightSourceMap } from '../celestial-surface';
import { withAirglowEnabled } from '../../atmosphere';
import type { AtmosphereClouds, AtmosphereOptics, AtmosphereCandidate } from '../../atmosphere';
import type { ShadowCloud } from '../../pipeline/shadow/cloud-shadow-renderer';
import type { CloudPresentation } from '../../earth-weather/cloud/cloud-presentation';
import type { CelestialBody } from '../../../physics/celestial-body';
import { EllipseLine } from '../../lines/ellipse-line';
import { LINE_RENDER_ORDER, type LineStyle } from '../../lines/line-style';

// 参照軌道線の色と、カメラ距離 [m] で濃さを上げるフェード帯(NEAR で 0、FAR で最大)。
const SATELLITE_REFERENCE_LINE_COLOR = 0xaab3c0;
const PLANET_REFERENCE_LINE_COLOR = 0xffffff;
const PLANET_ORBIT_LINE_FADE_NEAR_DIST = 1e9;
const PLANET_ORBIT_LINE_FADE_FAR_DIST = 1e10;
const SATELLITE_ORBIT_LINE_FADE_NEAR_DIST = 5e8;
const SATELLITE_ORBIT_LINE_FADE_FAR_DIST = 1e9;
const REFERENCE_LINE_OPACITY = 0.3;

// マップ専用の重ね書きが、このフレームに添える文字ラベル。
export interface MapOverlayLabel {
  readonly text: string;
  readonly pos: Vec3; // ECI
  readonly opacity: number;
}

// 恒星が光源として放つ光の見た目。
export interface StellarLight {
  readonly color: THREE.Color;
}

// 分類ごとの宣言(楕円体の半軸・環の帯・大気の光学)を def として読める天体1体の運動。
export interface DefinedCelestialBody extends CelestialBody {
  readonly def: CelestialBodyDef;
}

// 恒星1体の運動と、それが放つ光。
export interface StellarLightSource {
  readonly motion: StarCelestialBody;
  readonly stellarLight: StellarLight;
}

// 天体1体の表示が、照明・遮蔽・散乱の光源・遮蔽物として提供するインターフェース。
export interface CelestialIlluminationView {
  // 光源として扱うときの色つきボンドアルベド。反射光を配らない天体では null。
  readonly lightSourceAlbedo: Albedo | null;
  // 光源として焼くときに面ごとの色を引く全球のテクスチャ。持たない天体と、画像がまだ
  // 届いていない天体では null。
  readonly lightSourceMap: LightSourceMap | null;
  rings(motion: DefinedCelestialBody): RingSystemDef | null;
  cloudShadowAt(
    motion: DefinedCelestialBody, floatingOrigin: FloatingOrigin, displayTime: number,
  ): ShadowCloud | null;
  atmosphereCandidateAt(
    motion: DefinedCelestialBody, floatingOrigin: FloatingOrigin, displayTime: number,
    cameraPos: Vec3, radialScale: (center: Vec3) => number, graphics: GraphicsSettingsData,
  ): AtmosphereCandidate | null;
  // 「夜側の観察」で強めた環境光を届ける球の、天体中心からの半径 [m]。届けない天体では null。
  nightObservationRadius(motion: DefinedCelestialBody): number | null;
}

// 天体1体が、この1フレームの照明・影・大気へ差し出す源。
export interface CelestialIlluminationSource {
  readonly motion: DefinedCelestialBody;
  readonly view: CelestialIlluminationView;
}

export abstract class CelestialView {
  private referenceLineValue: EllipseLine | null = null;

  public get stellarLight(): StellarLight | null { return null; }
  public get atmosphereOptics(): AtmosphereOptics | null { return null; }
  public get lightSourceAlbedo(): Albedo | null { return null; }
  public get lightSourceMap(): LightSourceMap | null { return null; }
  public get surfaceTextureUrl(): string | null { return null; }
  public get surfaceDiagnostics(): CelestialSurfaceDiagnostics | null { return null; }
  public rings(_motion: DefinedCelestialBody): RingSystemDef | null { return null; }

  // この天体が持つ雲の統括。雲を持たない天体では null。
  public get cloudPresentation(): CloudPresentation | null { return null; }

  // 表示資源を組み、シーンへ一度だけ登録する。
  public abstract build(
    motion: CelestialMotion, scene: THREE.Scene, ringMaterials: RingMaterials,
  ): void;
  // displayTime 時点の運動と表示設定へ同期する。nowMs はこのフレームの実時刻 [ms]。
  public abstract sync(
    motion: CelestialMotion, displayTime: number, nowMs: number, camera: CameraFrame,
    star: StellarLightSource | null,
    graphics: GraphicsSettingsData, style: RenderStyle,
  ): void;

  // 大気の表示候補を、描画座標・画面密度・雲殻を含む renderer 入力へ変換する。
  public atmosphereCandidateAt(
    motion: DefinedCelestialBody, floatingOrigin: FloatingOrigin, displayTime: number,
    cameraPos: Vec3, radialScale: (center: Vec3) => number,
    graphics: GraphicsSettingsData,
  ): AtmosphereCandidate | null {
    // 大気の光学を持たない天体では null。
    const optics = this.atmosphereOptics;
    if (optics === null) return null;
    const center = motion.stateAt(displayTime).r;
    const def = motion.def;
    const radii = shapeSpheroidRadii(def.radius, 'shape' in def ? def.shape ?? null : null);
    const axis = motion.orientationAt(displayTime)?.axis ?? null;
    // 形状・雲・画面密度を同じ表示時刻とカメラ基準でまとめる。
    return {
      body: {
        center: floatingOrigin.RtoThreeV3(center),
        surfaceRadius: radii.equatorRadius,
        polarAxis: axis === null
          ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(axis.x, axis.y, axis.z).normalize(),
        polarRatio: radii.polarRadius / radii.equatorRadius,
        optics: withAirglowEnabled(optics, graphics.airglow),
        clouds: graphics.clouds ? this.atmosphereCloudsAt(motion, displayTime) : null,
      },
      distance: len(sub(cameraPos, center)),
      metersPerPixel: radialScale(center),
    };
  }

  // 大気の散乱へ立てる雲。雲を持たない天体では null。
  public atmosphereCloudsAt(
    _motion: DefinedCelestialBody, _displayTime: number,
  ): AtmosphereClouds | null { return null; }

  // この天体が持つ動的な雲場を表示時刻へ焼く。simSpeed は実時間 1 秒あたりに進む表示時刻 [s]。
  public bakeClouds(
    _renderer: WebGPURenderer, _displayTime: number, _simSpeed: number, _gpu?: GpuTimingSink,
  ): void {}

  // 影パスへ渡す雲の影の源。雲を持たない天体では null。
  public cloudShadowAt(
    _motion: DefinedCelestialBody, _floatingOrigin: FloatingOrigin, _displayTime: number,
  ): ShadowCloud | null { return null; }

  // 「夜側の観察」で強めた環境光を届ける球の、天体中心からの半径 [m]。届けない天体では null。
  public nightObservationRadius(_motion: DefinedCelestialBody): number | null { return null; }

  // マップ専用の重ね書きを、このフレームの表示状態へ同期し、添える文字ラベルを返す。
  public syncMapOverlay(
    _motion: CelestialMotion, _displayTime: number, _camera: CameraFrame, _visible: boolean,
  ): MapOverlayLabel | null { return null; }

  // 表示時刻の接触軌道要素と、カメラからの距離で決まる濃さへ参照軌道線を同期する。
  // visible が false のフレームは線の資源ごと解放する。
  public syncReferenceLine(
    motion: CelestialMotion, scene: THREE.Scene, displayTime: number, camera: CameraFrame, visible: boolean,
  ): void {
    if (!visible) {
      this.disposeReferenceLine();
      return;
    }
    const style = this.referenceLineStyle(motion, camera.position, displayTime);
    if (this.referenceLineValue === null) {
      this.referenceLineValue = new EllipseLine(style);
      scene.add(this.referenceLineValue.line);
    }
    // 表示時刻の接触要素と距離フェードを反映する。
    const centerMotion = motion.primary;
    const elements = centerMotion === null
      ? null : orbitalElementsOf(motion.stateAt(displayTime), centerMotion, displayTime);
    this.referenceLineValue.sync(elements, style, camera);
  }

  // 参照線の見た目。色は天体の種別、不透明度はカメラからの距離フェードが決める。
  private referenceLineStyle(motion: CelestialMotion, cameraPos: Vec3, displayTime: number): LineStyle {
    return {
      color: motion.kind === 'satellite'
        ? SATELLITE_REFERENCE_LINE_COLOR : PLANET_REFERENCE_LINE_COLOR,
      opacity: this.referenceLineOpacityFrom(motion, cameraPos, displayTime),
      renderOrder: LINE_RENDER_ORDER.reference,
    };
  }

  // 描画中の参照軌道線を ECI 点列として返す。線が無いあいだは空。
  public referenceLineSamples(count: number): readonly Vec3[] {
    return this.referenceLineValue?.samplePoints(count) ?? [];
  }

  // 参照軌道線の THREE 資源を、存在する場合だけ解放する。
  private disposeReferenceLine(): void {
    if (this.referenceLineValue === null) return;
    this.referenceLineValue.line.removeFromParent();
    this.referenceLineValue.dispose();
    this.referenceLineValue = null;
  }

  // 参照線と具象 View の資源をまとめて破棄する。
  public dispose(): void {
    this.disposeReferenceLine();
    this.disposeContents();
  }

  // 具象 View が持つ表示資源を解放する。
  protected abstract disposeContents(): void;

  // 天体種別ごとの距離帯を使い、参照線の不透明度を連続的に求める。
  private referenceLineOpacityFrom(motion: CelestialMotion, cameraPos: Vec3, displayTime: number): number {
    const isSatellite = motion.kind === 'satellite';
    const nearDist = isSatellite
      ? SATELLITE_ORBIT_LINE_FADE_NEAR_DIST : PLANET_ORBIT_LINE_FADE_NEAR_DIST;
    const farDist = isSatellite
      ? SATELLITE_ORBIT_LINE_FADE_FAR_DIST : PLANET_ORBIT_LINE_FADE_FAR_DIST;
    const distance = len(sub(motion.stateAt(displayTime).r, cameraPos));
    return clamp01((distance - nearDist) / (farDist - nearDist))
      * REFERENCE_LINE_OPACITY;
  }
}
