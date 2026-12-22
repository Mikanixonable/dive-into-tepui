// パイプラインの中間ターゲットを画面いっぱいへ映すデバッグ表示の一式。選択中の表示と、選択肢(DebugTargetId、
// 'off' を除く)ごとの合成マテリアルの表と、深度から位置・距離を復元するのに使うカメラ由来の uniform を持つ。
// 照度など 1 を超えうる値は、通常表示と同じトーンマッピングを通して出す。表示ごとに別のマテリアルを持つ —
// 1 枚をユニフォームで分岐させると、通常プレイの毎フレームで G バッファの全テクスチャを bind/sample することになる。
import * as THREE from 'three/webgpu';
import {
  abs, atan, cos, float, floor, getViewPosition, int, ivec2, length, log, max, sRGBTransferEOTF, sRGBTransferOETF,
  screenUV, select, sign,
  texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { TWO_PI } from '../../math/angle';
import { buildCompositeMaterial, toneMapped } from './composite';
import { octDecodeNormal } from './gbuffer';
import { viewPositionAt } from './view-ray';
import {
  CHAIN_DEBUG_TARGETS, PLANET_DIFFUSE_DEBUG_TARGETS, type ChainDebugTarget, type ChainDebugTargetId, type DebugTargetId,
  type PlanetDiffuseDebugTargetId,
} from './debug-target';
import { levelAt, type BandLayout } from './screen-space/band-pyramid';
import { MAX_REFLECTION_LEVEL_COUNT } from './screen-space/reflection-denoise';
import type { GBufferPass } from './gbuffer';
import type { Exposure } from './exposure';
import type { ShadowMaps } from './shadow/shadow-maps';
import type { MeshShadow } from './shadow/mesh-shadow';
import type { ShadowPass } from './shadow/shadow-pass';
import type { LightPrepass } from './light-prepass';
import type { ScreenSpacePass } from './screen-space/screen-space-pass';
import type { DiffuseCorrection } from './screen-space/diffuse-correction';
import type { ReflectionSourcePass } from './reflection-source-pass';
import type { ReflectionPass } from './reflection-pass';
import type { ScreenSpaceReflection } from './screen-space/screen-space-reflection';
import type { PlanetLightSource } from './lighting/planet-light-source';
import type { AtmospherePass } from './atmosphere-pass';
import type { LensPass } from './lens-pass';
import type { FloatNode, FloatUniform, Mat4Uniform, Vec3Node, Vec4Node } from '../tsl-types';

// 映り込みの当たり距離のデバッグ表示で白になる距離 [m]。
const REFLECTION_DISTANCE_DEBUG_RANGE = 1000;

// 通常表示を除くデバッグ表示の選択肢。
type DebugView = Exclude<DebugTargetId, 'off'>;

// 選択肢 view が、近傍拡散補正の帯と段の表示か。
function isChainView(view: DebugView): view is ChainDebugTargetId {
  return CHAIN_DEBUG_TARGETS.some(({ id }) => id === view);
}

// 選択肢 view が、向きを見る天体照のスロットごとの拡散照度の表示か。
function isPlanetDiffuseView(view: DebugView): view is PlanetDiffuseDebugTargetId {
  return PLANET_DIFFUSE_DEBUG_TARGETS.some(([id]) => id === view);
}

// デバッグ表示が覗く中間ターゲットの持ち主と、HDR の物理量を表示値へ写す露出係数の供給元。
interface DebugCompositeSources {
  readonly gbuffer: GBufferPass;
  readonly exposure: Exposure;
  readonly shadowMaps: ShadowMaps;
  readonly meshShadow: MeshShadow;
  readonly shadow: ShadowPass;
  readonly lightPrepass: LightPrepass;
  readonly screenSpace: ScreenSpacePass;
  readonly diffuseCorrection: DiffuseCorrection;
  readonly reflectionSource: ReflectionSourcePass;
  readonly reflectionPass: ReflectionPass;
  readonly reflection: ScreenSpaceReflection;
  readonly planetLight: PlanetLightSource;
  readonly atmosphere: AtmospherePass;
  readonly lens: LensPass;
}

export class DebugComposites {
  private readonly materials: Readonly<Record<
    Exclude<DebugView, ChainDebugTargetId | PlanetDiffuseDebugTargetId>, THREE.MeshBasicNodeMaterial
  >>;
  private readonly planetDiffuseMaterials: ReadonlyMap<PlanetDiffuseDebugTargetId, THREE.MeshBasicNodeMaterial>;
  // 帯の数と、段 0 の合流が補正の描画先へ直接書くか(ScreenSpacePass.mergesIntoCorrection)ごとの、帯と段の表示。初めて
  // その組で映すときに組む。
  private readonly chainMaterials = new Map<string, ReadonlyMap<ChainDebugTargetId, THREE.MeshBasicNodeMaterial>>();
  // いまの段の帯の数に無い帯と段の表示が映す黒。
  private readonly blankMaterial: THREE.MeshBasicNodeMaterial;
  // 深度と影スロットの表示が、深度から距離と描画座標を引き直す実カメラの値。合成パスは固定の直交カメラで描かれる
  // ので、TSL のカメラの組み込みノードは実カメラの値を返さない — syncCamera が毎フレーム書き込む。
  private readonly near: FloatUniform = uniform(1);
  private readonly far: FloatUniform = uniform(2);
  private readonly viewToWorld: Mat4Uniform = uniform(new THREE.Matrix4());
  // G バッファ深度から view 空間の位置を復元する、実カメラの逆射影行列。writeCamera が毎フレーム書き込む。
  public readonly depthProjInv: Mat4Uniform = uniform(new THREE.Matrix4());
  // 動きベクトルの表示が uv の差を画素の長さへ直す、描画バッファの寸法 [px]。writeCamera が毎フレーム書き込む。
  private readonly motionViewport = uniform(new THREE.Vector2(1, 1));
  private readonly gbuffer: GBufferPass;
  private readonly exposure: Exposure;
  private readonly shadowMaps: ShadowMaps;
  private readonly meshShadow: MeshShadow;
  private readonly screenSpacePass: ScreenSpacePass;
  private readonly diffuseCorrection: DiffuseCorrection;
  private readonly reflectionPass: ReflectionPass;
  private readonly reflection: ScreenSpaceReflection;

  // 画面いっぱいへ映す中間ターゲットの選択。'off' なら通常表示。
  private _target: DebugTargetId = 'off';

  // 映す中間ターゲットの持ち主 sources を受けて、表示ごとの合成マテリアルを組む。
  public constructor(sources: DebugCompositeSources) {
    const { gbuffer, exposure, lightPrepass, planetLight, reflection } = sources;
    this.gbuffer = gbuffer;
    this.exposure = exposure;
    this.shadowMaps = sources.shadowMaps;
    this.meshShadow = sources.meshShadow;
    this.screenSpacePass = sources.screenSpace;
    this.diffuseCorrection = sources.diffuseCorrection;
    this.reflectionPass = sources.reflectionPass;
    this.reflection = reflection;
    const screenSpacePass = sources.screenSpace;
    const diffuseCorrection = sources.diffuseCorrection;
    const material = (color: Vec4Node): THREE.MeshBasicNodeMaterial => buildCompositeMaterial(gbuffer, color);
    const toneMappedColor = (color: Vec3Node): Vec4Node => vec4(toneMapped(color, exposure), 1);
    // 照度・陰影は 1 を超え得る HDR 値なので、通常表示と同じトーンマッピングを通してから
    // 画面へ出す(1 天文単位の放射照度は π を超えるため、通さないと全面白になる)。
    const hdr = (source: THREE.Texture): THREE.MeshBasicNodeMaterial => material(
      toneMappedColor(texture(source, screenUV).rgb),
    );
    this.blankMaterial = material(vec4(0, 0, 0, 1));
    this.planetDiffuseMaterials = new Map(PLANET_DIFFUSE_DEBUG_TARGETS.map(([id], slot) => (
      [id, hdr(lightPrepass.directionalPlanetDiffuseTexture(slot))] as const)));
    this.materials = {
      normal: material(vec4(octDecodeNormal(texture(gbuffer.normalTexture, screenUV).rg).mul(0.5).add(0.5), 1)),
      roughness: material(vec4(vec3(texture(gbuffer.roughnessTexture, screenUV).r), 1)),
      basecolor: material(vec4(texture(gbuffer.basecolorTexture, screenUV).rgb, 1)),
      metalness: material(vec4(vec3(this.metalness()), 1)),
      emissive: hdr(gbuffer.emissiveTexture),
      depth: material(vec4(vec3(this.logDepth(texture(gbuffer.depthTexture, screenUV).r)), 1)),
      motion: material(vec4(this.motionColor(), 1)),
      // 4 枚のスロットを 2x2 に並べて画面いっぱいへ映す。線形深度なのでそのまま濃淡として
      // 読め(遠いほど白)、使われていないスロットは真っ白のまま残る。
      'shadow-map': material(vec4(vec3(this.shadowSlotGrid()), 1)),
      'shadow-map-slot': material(vec4(this.shadowSlotColor(), 1)),
      shadow: material(vec4(vec3(texture(sources.shadow.texture, screenUV).r), 1)),
      diffuse: hdr(lightPrepass.diffuseTexture),
      'direct-specular': hdr(lightPrepass.directSpecularTexture),
      'far-specular': hdr(lightPrepass.farSpecularTexture),
      'undirected-far-diffuse': hdr(lightPrepass.undirectedFarDiffuseTexture),
      'upsampled-correction': material(vec4(
        this.signedCorrection(texture(diffuseCorrection.upsampledTarget.texture, screenUV)), 1,
      )),
      correction: material(vec4(this.signedCorrection(diffuseCorrection.valueAtUv(screenUV)), 1)),
      'history-length': material(vec4(vec3(screenSpacePass.normalizedHistoryAt(screenUV)), 1)),
      'bounce-source': hdr(screenSpacePass.surfaceRadianceTexture),
      'reflection-source': hdr(sources.reflectionSource.texture),
      'reflection-depth': material(vec4(vec3(this.reflectionDepth()), 1)),
      'raw-reflection-weight': material(vec4(vec3(reflection.rawWeightAt(screenUV)), 1)),
      'raw-reflection-distance': material(
        vec4(vec3(this.reflectionDistance(reflection.rawWeightedDistanceAt(screenUV))), 1),
      ),
      'raw-reflection': material(toneMappedColor(reflection.rawWeightedImageAt(screenUV))),
      'denoised-reflection-weight': material(vec4(vec3(reflection.denoisedWeightAt(screenUV)), 1)),
      'denoised-reflection-distance': material(
        vec4(vec3(this.reflectionDistance(reflection.denoisedWeightedDistanceAt(screenUV))), 1),
      ),
      'denoised-reflection': material(toneMappedColor(reflection.denoisedWeightedImageAt(screenUV))),
      'reflection-denoise-level': material(vec4(this.reflectionDenoiseLevel(), 1)),
      atmosphere: hdr(sources.atmosphere.inspectTexture),
      lens: material(toneMappedColor(sources.lens.redistributedLight())),
      'planet-light': material(toneMappedColor(planetLight.imageRadianceAt(screenUV))),
    };
  }

  // このフレームに画面いっぱいへ映す中間ターゲット。
  public get target(): DebugTargetId { return this._target; }

  // 画面いっぱいへ映す中間ターゲットを target に選ぶ。次の描画から効く。
  public setTarget(target: DebugTargetId): void {
    this._target = target;
  }

  // 選択肢 view の合成マテリアル。帯と段の表示は、いまの段の帯の数で描いた中間ターゲットを映し、その帯の数に無い
  // 帯と段なら黒。
  public materialFor(view: DebugView): THREE.MeshBasicNodeMaterial {
    if (isPlanetDiffuseView(view)) return this.planetDiffuseMaterials.get(view)!;
    if (!isChainView(view)) return this.materials[view];
    const { bandLayout, mergesIntoCorrection } = this.screenSpacePass;
    return this.chainMaterialsOf(bandLayout, mergesIntoCorrection).get(view) ?? this.blankMaterial;
  }

  // 符号付きの補正の絵 source を、符号を色分けして映す合成マテリアル。呼び手が使い終えたら解放する。
  public signedCorrectionMaterial(source: THREE.Texture): THREE.MeshBasicNodeMaterial {
    return buildCompositeMaterial(this.gbuffer, vec4(this.signedCorrection(texture(source, screenUV)), 1));
  }

  // 帯の数 count で描いた帯と段の表示の合成マテリアル。その帯の数に無い帯と段は持たない。初めて引いたときに組む。
  private chainMaterialsOf(
    layout: BandLayout, mergesIntoCorrection: boolean,
  ): ReadonlyMap<ChainDebugTargetId, THREE.MeshBasicNodeMaterial> {
    const key = `${JSON.stringify(layout)}:${mergesIntoCorrection}`;
    const existing = this.chainMaterials.get(key);
    if (existing !== undefined) return existing;
    const materials = new Map(CHAIN_DEBUG_TARGETS.flatMap((target) => {
      const color = this.chainColor(target, layout, mergesIntoCorrection);
      return color === null ? [] : [[target.id, buildCompositeMaterial(this.gbuffer, color)] as const];
    }));
    this.chainMaterials.set(key, materials);
    return materials;
  }

  // 帯の数 count で描いた、帯と段の表示 target の色。補正は符号を色分けし、代表の面は法線を映す。その帯の数に無い
  // 帯と段と、書かれない段 0 の合流の均された割合(mergesIntoCorrection)は null。そのとき段 0 の合流は補正の描画先を映す。
  private chainColor(target: ChainDebugTarget, layout: BandLayout, mergesIntoCorrection: boolean): Vec4Node | null {
    const count = layout.length;
    const corrections = this.diffuseCorrection;
    switch (target.kind) {
      // 段 level の描画先は、帯 level〜count − 1 を packedBands の並びで詰めて持つ。
      case 'band':
      case 'reduced': {
        const { level, band } = target;
        if (band >= count) return null;
        const textures = corrections.bandTextures(layout, level);
        const sourceSize = texture(textures[0]!).size(int(0)) as THREE.Node<'uvec2'>;
        const texel = ivec2(floor(screenUV.mul(vec2(sourceSize))));
        const { bands } = levelAt(textures, layout, level, texel, this.exposure.factor);
        const value = bands[band - level]!;
        return this.signedColor(value);
      }
      case 'representative':
        return target.level < count ? vec4(this.representativeNormal(target.level), 1) : null;
      case 'merged':
      case 'merged-share': {
        if (target.level >= count - 1) return null;
        const direct = mergesIntoCorrection && target.level === 0;
        if (direct && target.kind === 'merged-share') return null;
        const source = direct ? corrections.upsampledTarget.texture : corrections.mergedTarget(layout, target.level).texture;
        const merged = texture(source, screenUV);
        return target.kind === 'merged'
          ? this.signedColor(merged.rgb)
          : vec4(vec3(merged.a), 1);
      }
    }
  }

  // 帯や合流の補正 value を、符号を色分けして映す色。詰めた帯や合流の出力の α は値なので、書かれた画素として扱う。
  private signedColor(value: Vec3Node): Vec4Node {
    return vec4(this.signedCorrection(vec4(value, 1)), 1);
  }

  // 段 level の代表の面の法線を 0..1 へ写した色。代表に面がなければ黒。
  private representativeNormal(level: number): Vec3Node {
    const surfaces = this.screenSpacePass.inputPyramid;
    const pixel = ivec2(floor(screenUV.mul(surfaces.sizeAt(level))));
    const { depth, encodedNormal } = surfaces.surfaceAt(level, pixel);
    return select(depth.greaterThan(0), octDecodeNormal(encodedNormal).mul(0.5).add(0.5), vec3(0));
  }

  // 深度から距離・位置を引き直す表示のために、実カメラ camera の値を uniform へ書き込む。
  // width × height は描画バッファの寸法 [px] で、動きベクトルの表示が読む。
  public writeCamera(camera: THREE.Camera, width: number, height: number): void {
    this.depthProjInv.value.copy(camera.projectionMatrixInverse);
    this.viewToWorld.value.copy(camera.matrixWorld);
    this.motionViewport.value.set(width, height);
    if (camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera) {
      this.near.value = camera.near;
      this.far.value = camera.far;
    }
  }

  // 全マテリアルを解放する。
  public dispose(): void {
    const chainMaterials = [...this.chainMaterials.values()].flatMap((materials) => [...materials.values()]);
    for (const material of [...Object.values(this.materials), ...chainMaterials, this.blankMaterial]) {
      material.dispose();
    }
  }

  // 符号付きの値を成分ごとに、画面に出る値が 0 で中間灰、正で明るく、負で暗くなるよう写す。大きさの階調は
  // 他の表示が画面に出す階調(トーンマッピングと sRGB 符号化)と同じにする。
  // α が 0 の texel は黒にする。
  private signedCorrection(texel: Vec4Node): Vec3Node {
    const value = texel.rgb;
    const magnitude = sRGBTransferOETF(toneMapped(abs(value), this.exposure)) as Vec3Node;
    // 画面へ出るときの sRGB 符号化を打ち消す — 省くと 0 が中間灰より明るく出る。
    const signed = sRGBTransferEOTF(sign(value).mul(magnitude).mul(0.5).add(0.5)) as Vec3Node;
    return select(texel.a.equal(0), vec3(0), signed);
  }

  // G バッファのベース色の α に載っている金属度。物体の無い画素は 0。
  private metalness(): FloatNode {
    const metalness = texture(this.gbuffer.basecolorTexture, screenUV).a;
    return select(this.gbuffer.covered(), metalness, float(0));
  }

  // RGBA 動き添付の rg を、方向の色相・対数の画素長・棄却色へ写す。
  private motionColor(): Vec3Node {
    // 画素で測った動きの長さと、向きを 0..1 にした色相。
    const movement = texture(this.gbuffer.motionTexture, screenUV).rg;
    const magnitude = length(movement.mul(this.motionViewport));
    const hue = atan(movement.y, movement.x).add(Math.PI).div(TWO_PI);
    // 色相を色の輪へ写し、明るさは 0..32 px を対数で 0..1 へ。履歴なし(MOTION_NO_HISTORY)の画素は紫。
    const wheel = vec3(
      cos(hue.mul(TWO_PI)).mul(0.5).add(0.5),
      cos(hue.mul(TWO_PI).add(TWO_PI / 3)).mul(0.5).add(0.5),
      cos(hue.mul(TWO_PI).add((4 * Math.PI) / 3)).mul(0.5).add(0.5),
    );
    const brightness = log(magnitude.add(1)).div(Math.log(33)).clamp(0, 1);
    const rejected = max(abs(movement.x), abs(movement.y)).greaterThan(1000);
    return select(rejected, vec3(0.65, 0.05, 0.9), wheel.mul(brightness));
  }

  // 影のスロット 4 枚を 2x2 のタイルとして 1 枚のノードへ畳む。
  private shadowSlotGrid(): FloatNode {
    const tileUV = screenUV.mul(2).fract();
    const parameters = this.shadowMaps.uniformArrays.parameters;
    const left = screenUV.x.lessThan(0.5);
    // screenUV は上端が原点なので、y の小さいほうが画面の上段。
    const top = screenUV.y.lessThan(0.5);
    // 深度マップはメートルで持っているので、スロットごとの深度の幅(far − near)で割って濃淡へ直す。
    const tile = (layer: number): FloatNode => {
      const slot = parameters.element(layer);
      return texture(this.shadowMaps.texture, tileUV).depth(int(layer)).r
        .div(max(slot.y.sub(slot.x), 1e-6));
    };
    const topRow = select(left, tile(0), tile(1));
    const bottomRow = select(left, tile(2), tile(3));
    return select(top, topRow, bottomRow);
  }

  // G バッファ深度から復元した位置を覆う影スロットの色。どのスロットも覆っていなければ黒。
  private shadowSlotColor(): Vec3Node {
    const viewPos = viewPositionAt(this.gbuffer.depthTexture, this.depthProjInv);
    const worldPos: Vec3Node = this.viewToWorld.mul(vec4(viewPos, 1)).xyz;
    return this.meshShadow.slotDebugColor(worldPos);
  }

  // 深度バッファの生値を near/far 間の対数スケール(0=near, 1=far)へ変換する。素の深度値は
  // near=2m/far=2e12m のスケールでは端に潰れて識別できないため、対数を挟むことで
  // 精度の落ち方そのものを見えるようにする。depth はいま描いている画素の生値。
  private logDepth(depth: FloatNode): FloatNode {
    // 深度の生値から距離への逆写像は投影方式ごとに違う(透視は 1/z、平行投影は線形)ので、
    // 生値ではなく復元位置の view 空間 z から測る — 逆射影行列がその違いを吸収する。
    const dist = getViewPosition(screenUV, depth, this.depthProjInv).z.negate();
    return log(dist.div(this.near)).div(log(this.far.div(this.near)));
  }

  // 映り込みのパスが縮小した素の深度を、logDepth の目盛りを裏返して近いほど明るく写す。面の無い
  // 画素(と、映り込みを切っているフレーム)は黒。
  private reflectionDepth(): FloatNode {
    const depth = this.reflectionPass.depthAt(screenUV);
    return select(depth.greaterThan(0), this.logDepth(depth).oneMinus(), float(0));
  }

  // 映り込みの重みを掛けた当たり距離 distance [m] を、1 cm で 0、REFLECTION_DISTANCE_DEBUG_RANGE で 1 になる対数の
  // 濃淡へ写す。当たらなかった画素は黒。
  private reflectionDistance(distance: FloatNode): FloatNode {
    const scaled = log(distance.div(0.01)).div(Math.log(REFLECTION_DISTANCE_DEBUG_RANGE / 0.01));
    return select(distance.greaterThan(0), scaled.clamp(0, 1), float(0));
  }

  // 映り込みを均すのに読んだ段を、段 + 1 を最大段数で割った線形の灰(1 で切る)へ写す。w̄ が 0 の画素は
  // 青、均した値を書いていない(映り込みを切った)フレームは黒。目盛りを変えるときは
  // tools/render-lab-reflection-levels.mjs の読み戻しも揃える。
  private reflectionDenoiseLevel(): Vec3Node {
    const level = this.reflection.denoiseLevelAt(screenUV);
    const gray = vec3(level.add(1).div(MAX_REFLECTION_LEVEL_COUNT).clamp(0, 1));
    return select(level.greaterThan(-0.5), gray, select(level.greaterThan(-1.5), vec3(0, 0, 1), vec3(0)));
  }
}
