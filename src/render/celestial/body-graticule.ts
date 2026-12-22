// 模式図スタイルで天体へ貼る経緯度グリッド線。頂点は自転前のモデル座標(+Y が自転軸、+Z が
// 本初子午線)で、半径 1 の球面の GRATICULE_RADIUS_RATIO 倍に置く。天体の位置・スケール・
// 自転姿勢を持つ group の子として置いて使う。
import { DEG_TO_RAD } from '../../math/angle';
import * as THREE from 'three/webgpu';
import { markOverlay } from '../pipeline/lit-layer';
import {
  GRATICULE_STEP_DEG, GRATICULE_COLOR, GRATICULE_OPACITY, GRATICULE_RADIUS_RATIO,
} from '../schematic-style';

// 球のシルエットが1px未満の誤差で見えるのに十分な、円1本あたりの分割数。
const CIRCLE_SEGMENTS = 128;

// 全天体で共有する経緯線のジオメトリとマテリアル。遅延生成し、以後ずっと保持する。
let sharedGeometry: THREE.BufferGeometry | null = null;
let sharedMaterial: THREE.LineBasicMaterial | null = null;

// 緯度・経度 [deg] から、半径 radiusRatio の球面上の点をモデル座標(経度 0 が +Z)で返す。
export function latLonPoint(latDeg: number, lonDeg: number, radiusRatio: number): THREE.Vector3 {
  const latRad = latDeg * DEG_TO_RAD;
  const lonRad = lonDeg * DEG_TO_RAD;
  const c = radiusRatio * Math.cos(latRad);
  return new THREE.Vector3(c * Math.sin(lonRad), radiusRatio * Math.sin(latRad), c * Math.cos(lonRad));
}

// 2点ぶんの座標を LineSegments 用の頂点配列へ追記する。
export function pushSegment(points: number[], a: THREE.Vector3, b: THREE.Vector3): void {
  points.push(a.x, a.y, a.z, b.x, b.y, b.z);
}

// 経線1本(極から極まで)を、隣接点どうしのセグメントの列として積む。
function pushMeridian(points: number[], lonDeg: number): void {
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const lat0 = -90 + (180 * i) / CIRCLE_SEGMENTS;
    const lat1 = -90 + (180 * (i + 1)) / CIRCLE_SEGMENTS;
    pushSegment(points, latLonPoint(lat0, lonDeg, GRATICULE_RADIUS_RATIO), latLonPoint(lat1, lonDeg, GRATICULE_RADIUS_RATIO));
  }
}

// 緯線1本(全周)を、隣接点どうしのセグメントの列として積む。
function pushParallel(points: number[], latDeg: number): void {
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const lon0 = (360 * i) / CIRCLE_SEGMENTS;
    const lon1 = (360 * (i + 1)) / CIRCLE_SEGMENTS;
    pushSegment(points, latLonPoint(latDeg, lon0, GRATICULE_RADIUS_RATIO), latLonPoint(latDeg, lon1, GRATICULE_RADIUS_RATIO));
  }
}

// GRATICULE_STEP_DEG 刻みの経線と緯線(両極を除く)を1つのバッファへ詰める。
function buildGeometry(): THREE.BufferGeometry {
  const points: number[] = [];
  for (let lonDeg = 0; lonDeg < 360; lonDeg += GRATICULE_STEP_DEG) pushMeridian(points, lonDeg);
  for (let latDeg = -90 + GRATICULE_STEP_DEG; latDeg < 90; latDeg += GRATICULE_STEP_DEG) {
    pushParallel(points, latDeg);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
  return geometry;
}

// 共有ジオメトリを遅延生成して返す。
function graticuleGeometry(): THREE.BufferGeometry {
  if (sharedGeometry === null) sharedGeometry = buildGeometry();
  return sharedGeometry;
}

// 共有マテリアルを遅延生成して返す。
function graticuleMaterial(): THREE.LineBasicMaterial {
  if (sharedMaterial === null) {
    sharedMaterial = new THREE.LineBasicMaterial({
      color: GRATICULE_COLOR, transparent: true, opacity: GRATICULE_OPACITY, depthWrite: false,
    });
  }
  return sharedMaterial;
}

// 天体1つぶんの経緯度グリッド線。ジオメトリ・マテリアルは全天体で共有する。
export class BodyGraticule {
  private readonly line: THREE.LineSegments;

  // 共有ジオメトリ・共有マテリアルを参照する線オブジェクトを1つ作る。
  public constructor() {
    this.line = new THREE.LineSegments(graticuleGeometry(), graticuleMaterial());
    markOverlay(this.line);
  }

  // 天体の位置・スケール・自転姿勢を持つ group の子として置く。
  public addTo(parent: THREE.Object3D): void {
    parent.add(this.line);
  }

  // グリッドの表示・非表示を切り替える。
  public setVisible(visible: boolean): void {
    this.line.visible = visible;
  }

  // line を親から外す。共有のジオメトリ・マテリアルは残す。
  public dispose(): void {
    this.line.removeFromParent();
  }
}
