// クリア色はレンダラの共有状態なので、パスが自分の色で消すあいだだけ差し替え、
// 終わったら元の色・アルファへ戻す。その退避・設定・復元をここに集約する。
import * as THREE from 'three/webgpu';

// withClearColor が触るレンダラの面。
export interface ClearColorRenderer {
  getClearColor(target: THREE.Color): THREE.Color;
  getClearAlpha(): number;
  setClearColor(color: number | THREE.Color, alpha: number): void;
}

// 退避先。入れ子の深さぶんだけ確保して使い回すので、毎フレームの確保は起きない。
const savedColors: THREE.Color[] = [];
let depth = 0;

// body のあいだだけクリア色を color / alpha にする。正常終了でも例外でも、
// 元の色・アルファへ戻してから抜ける。入れ子に呼んでもよい。
export function withClearColor(
  renderer: ClearColorRenderer, color: number | THREE.Color, alpha: number, body: () => void,
): void {
  const savedColor = savedColors[depth] ?? new THREE.Color();
  savedColors[depth] = savedColor;
  depth += 1;
  const savedAlpha = renderer.getClearAlpha();
  renderer.getClearColor(savedColor);
  renderer.setClearColor(color, alpha);
  try {
    body();
  } finally {
    depth -= 1;
    renderer.setClearColor(savedColor, savedAlpha);
  }
}
