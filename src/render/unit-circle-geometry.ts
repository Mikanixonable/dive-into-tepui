// XY 平面の単位円(半径 1)を折れ線で閉じたジオメトリ。半径・位置・向きは
// 利用側の Object3D の scale / position / quaternion で与える。
import * as THREE from 'three/webgpu';
import { TWO_PI } from '../math/angle';

// segments 分割の単位円ジオメトリを新しく組む。始点と終点を重ねた segments + 1 点で
// 閉じる(WebGPU は LineLoop を描かない)。解放は持ち主の責任で、共有したい利用側は
// 返り値を保持して使い回す。
export function unitCircleGeometry(segments: number): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 3);
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * TWO_PI;
    positions[i * 3] = Math.cos(a);
    positions[i * 3 + 1] = Math.sin(a);
    positions[i * 3 + 2] = 0;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geometry;
}
