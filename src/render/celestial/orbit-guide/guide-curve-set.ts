// 鍵付きの宣言の列に対応する GuideCurve の集合。初めて出てきた鍵の曲線を組んでシーンへ
// 加え、宣言から消えた鍵の曲線はシーンから外して破棄する。
import type * as THREE from 'three/webgpu';
import { GuideCurve } from './guide-curve';
import type { LineStyle } from '../../lines/line-style';
import type { Vec3 } from '../../../math/vec3';

export class GuideCurveSet {
  // 鍵ごとの曲線。
  private readonly curves = new Map<string, GuideCurve>();

  // 曲線を足す先のシーンを受ける。
  public constructor(private readonly scene: THREE.Scene) {}

  // 鍵に対応する曲線。初めて出てきた鍵の線はここで組んでシーンへ加える。style は最初の
  // フレームの見た目で、maxVertices は収束しない曲線の頂点数の打ち切り。
  public curveFor(key: string, style: LineStyle, maxVertices?: number): GuideCurve {
    const existing = this.curves.get(key);
    if (existing !== undefined) return existing;
    const curve = new GuideCurve(style, maxVertices);
    this.scene.add(curve.line);
    this.curves.set(key, curve);
    return curve;
  }

  // 宣言の列に現れない鍵の曲線を、シーンから外して破棄する。
  public retainOnly(displays: readonly { readonly key: string }[]): void {
    const keys = new Set(displays.map((display) => display.key));
    for (const [key, curve] of this.curves) {
      if (keys.has(key)) continue;
      curve.line.removeFromParent();
      curve.dispose();
      this.curves.delete(key);
    }
  }

  // 鍵の曲線上の count+1 点を ECI 絶対座標で返す(両端を含む)。曲線が無い・消えている
  // あいだは空。
  public samplePoints(key: string, count: number): readonly Vec3[] {
    return this.curves.get(key)?.samplePoints(count) ?? [];
  }

  // 全ての曲線をシーンから外して破棄する。
  public dispose(): void {
    for (const curve of this.curves.values()) {
      curve.line.removeFromParent();
      curve.dispose();
    }
    this.curves.clear();
  }
}
