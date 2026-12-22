// 撃破時に飛び散る破片1個の表示と、全個体が共有する描画資源とプール。個体は数種類の形から1つを
// 抽選し、個体ごとの色で描く。
import * as THREE from 'three/webgpu';
import { mulberry32, randIn, randInt, randSym } from '../../../math/random';
import { InstancedPool } from '../../instanced-pool';
import { attachThermalEmissive } from '../../thermal-emissive';
import { memoTemplate } from '../model-template';
import { DynamicView, type DynamicRenderSource, type DynamicViewFrame } from '../dynamic-view';
import debrisChunkData from '../../../assets/models/debrisChunk.json';
import debrisPanelData from '../../../assets/models/debrisPanel.json';
import debrisRodData from '../../../assets/models/debrisRod.json';
import type { InstancedPoolSet } from '../instanced-pools';
import type { KinematicState } from '../../../physics/kinematic-state';

// 飛散片ジオメトリのバリアント数。1つごとにプールが1本増え、起動時のシェーダのコンパイルが伸びる。
// **7 未満にすると**、形状空間を等間隔にサンプリングするため 6 つの形状のどれかが 1 つも生成されなくなる。
const DEBRIS_FRAGMENT_VARIANT_COUNT = 7;
// バリアントの寸法を決める乱数のシード(起動のたびに形が変わらないよう固定する)。
const DEBRIS_FRAGMENT_SEED = 0xdeb71;
// 破片のうち、外殻の塗装ではなく機体内部の暗色部が割れたぶんの色。
const SHIP_DARK_HULL_COLOR = '#2e3340';

const debrisChunkTemplate = memoTemplate<THREE.Mesh>(debrisChunkData);
const debrisPanelTemplate = memoTemplate<THREE.Mesh>(debrisPanelData);
const debrisRodTemplate = memoTemplate<THREE.Mesh>(debrisRodData);

// 頂点を index 順に写像して法線を再計算する(乱数を使う写像でも呼び出し順が保たれる)
function displaceVertices(geo: THREE.BufferGeometry, map: (x: number, y: number, z: number) => [number, number, number]): void {
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = map(pos.getX(i), pos.getY(i), pos.getZ(i));
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

// 飛散片ジオメトリを1つ、単位スケールで生成する。kind [0, 1) が6つの形のどれになるかを決め、
// rand が寸法の細部を決める。個体ごとの最終的な大きさは表示ルートの scale で決まる。
function buildDebrisFragmentGeometry(rand: () => number, kind: number): THREE.BufferGeometry {
  if (kind < 0.22) {
    // 破損した外殻チャンク
    const geo = debrisChunkTemplate().geometry.clone();
    displaceVertices(geo, (x, y, z) => [x * randIn(rand, 0.5, 1.7), y * randIn(rand, 0.5, 1.7), z * randIn(rand, 0.4, 2)]);
    return geo;
  } else if (kind < 0.42) {
    // 平板パネル
    const geo = debrisPanelTemplate().geometry.clone();
    geo.scale(randIn(rand, 1.5, 2.7), randIn(rand, 0.06, 0.14), randIn(rand, 0.7, 1.5));
    return geo;
  } else if (kind < 0.58) {
    // 構造ロッド
    const geo = debrisRodTemplate().geometry.clone();
    geo.scale(randIn(rand, 0.8, 1.2), randIn(rand, 2.2, 3.6), randIn(rand, 0.8, 1.2));
    return geo;
  } else if (kind < 0.72) {
    // 歪んだ八面体
    const geo = new THREE.OctahedronGeometry(1, 0);
    displaceVertices(geo, (x, y, z) => [x * randIn(rand, 0.5, 1.5), y * randIn(rand, 0.5, 1.5), z * randIn(rand, 0.7, 1.6)]);
    return geo;
  } else if (kind < 0.86) {
    // 薄い歪んだ板
    const geo = new THREE.BoxGeometry(1, 1, 1);
    displaceVertices(geo, (x, y, z) => [x + randSym(0.175, rand), y + randSym(0.175, rand), z * 0.12]);
    geo.scale(randIn(rand, 1.2, 2.2), randIn(rand, 1.2, 2.2), 0.12);
    return geo;
  } else {
    // 細い棒材
    const geo = new THREE.BoxGeometry(0.15, 1, 0.15);
    geo.scale(randIn(rand, 0.8, 1.2), randIn(rand, 2, 3.6), randIn(rand, 0.8, 1.2));
    return geo;
  }
}

let debrisFragmentGeometries: THREE.BufferGeometry[] | null = null;
let debrisFragmentMaterial: THREE.MeshStandardNodeMaterial | null = null;

// 飛散片の全個体が共有するジオメトリ群(バリアント)と単一マテリアルを返す。初回に一度だけ構築する。
function debrisFragmentResources(): { geometries: readonly THREE.BufferGeometry[]; material: THREE.Material } {
  if (!debrisFragmentGeometries) {
    const rand = mulberry32(DEBRIS_FRAGMENT_SEED);
    debrisFragmentGeometries = [];
    // 形状の区分（[0, 1) 区間）を等間隔にサンプリングする。乱択だとバリアント数が少ないときに同じ形状へ偏る。
    for (let i = 0; i < DEBRIS_FRAGMENT_VARIANT_COUNT; i++) {
      debrisFragmentGeometries.push(
        buildDebrisFragmentGeometry(rand, (i + 0.5) / DEBRIS_FRAGMENT_VARIANT_COUNT));
    }
    debrisFragmentMaterial = attachThermalEmissive(
      new THREE.MeshStandardNodeMaterial({ color: 0xffffff, flatShading: true, roughness: 0.65, metalness: 0 }),
      'instance');
  }
  return { geometries: debrisFragmentGeometries, material: debrisFragmentMaterial! };
}

// 飛散片を、形のバリアントごとに1本の InstancedMesh へ積むプールの束。
export class DebrisFragmentPools implements InstancedPoolSet {
  private readonly pools: readonly InstancedPool[];

  // 1フレームに積める飛散片の数 capacity だけ、バリアントごとのプールの枠を確保する。
  public constructor(scene: THREE.Scene, capacity: number) {
    const { geometries, material } = debrisFragmentResources();
    this.pools = geometries.map(
      (geo) => new InstancedPool(scene, geo, material, capacity, true, 0, true));
  }

  // このフレームぶんを全バリアントのプールへ積み始める。
  public beginFrame(): void {
    for (const pool of this.pools) pool.beginFrame();
  }

  // このフレームぶんを全バリアントのプールへ積み終える。
  public endFrame(): void {
    for (const pool of this.pools) pool.endFrame();
  }

  // 全バリアントのプールの InstancedMesh を解放する。
  public dispose(): void {
    for (const pool of this.pools) pool.dispose();
  }

  // 飛散片1個を、バリアント variant のプールへ個体色 color で積む。
  public push(variant: number, fragment: THREE.Object3D, color: THREE.Color): void {
    this.pools[variant]!.push(fragment, color);
  }
}

// 飛散片1個。表示ルートの変換で、抽選したバリアントの共有ジオメトリをプールへ積む。
export class DebrisFragmentView extends DynamicView {
  private readonly fragmentVariant: number;
  private readonly fragmentColor: THREE.Color;

  // どのバリアントジオメトリで、どの色で描くかを生成時に1度だけ抽選する。
  public constructor(accent: string | number, size: number, scene?: THREE.Scene) {
    const root = new THREE.Object3D();
    root.scale.setScalar(size);
    super(root, scene, false);
    this.fragmentVariant = randInt(Math.random, DEBRIS_FRAGMENT_VARIANT_COUNT);
    const dark = Math.random() < 0.30;
    this.fragmentColor = new THREE.Color(dark ? SHIP_DARK_HULL_COLOR : accent);
  }

  // 破片はバリアントごとの共有ジオメトリへ積む。
  protected override syncModel(
    _source: DynamicRenderSource,
    _displayed: KinematicState | null,
    viewFrame: DynamicViewFrame,
  ): void {
    viewFrame.pools.get(DebrisFragmentPools).push(this.fragmentVariant, this.object, this.fragmentColor);
  }
}
