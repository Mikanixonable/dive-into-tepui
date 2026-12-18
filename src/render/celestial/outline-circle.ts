// 模式図スタイルで、環・恒星などの輪郭を線1本の円として描く。単位円(XY 平面、半径 1)の
// ジオメトリを全利用者で共有し、半径・位置・向きは線の Object3D に与える。
import * as THREE from 'three/webgpu';
import { markOverlay } from '../pipeline/lit-layer';
import { OUTLINE_CIRCLE_COLOR } from '../schematic-style';
import { unitCircleGeometry } from '../unit-circle-geometry';

const SEGMENTS = 128;

let sharedGeometry: THREE.BufferGeometry | null = null;

// 半径1・XY平面上の単位円ジオメトリを遅延生成して使い回す。
function getSharedGeometry(): THREE.BufferGeometry {
  sharedGeometry ??= unitCircleGeometry(SEGMENTS);
  return sharedGeometry;
}

export interface OutlineCircle {
  readonly line: THREE.Line;
  // 自前の material を解放する。共有の geometry は残す。
  readonly dispose: () => void;
}

// 単位円の輪郭線を1つ生成する。半径・位置・向きはメッシュの scale/position/quaternion で制御する。
export function createOutlineCircle(): OutlineCircle {
  const material = new THREE.LineBasicMaterial({ color: OUTLINE_CIRCLE_COLOR });
  const line = new THREE.Line(getSharedGeometry(), material);
  markOverlay(line);
  return { line, dispose: () => material.dispose() };
}
