// 軌道標識の軌道線の描画資源。1フレームぶんの宣言の列を、標識1件ごとの曲線へ反映する。
// 描かれている点列を、宣言が添えた所属先の識別情報とともに返す。
import type * as THREE from 'three/webgpu';
import type { GuideCurveDisplay } from '../celestial/orbit-guide/guide-curve';
import { GuideCurveSet } from '../celestial/orbit-guide/guide-curve-set';
import type { CameraFrame } from '../camera/camera-frame';
import type { Vec3 } from '../../math/vec3';

// このフレームに描く標識の軌道線1本。ownerKeys はこの線が属する対象(被選択物の id)。
export interface OrbitSlotLineDisplay extends GuideCurveDisplay {
  readonly key: string;
  readonly ownerKeys: readonly string[];
}

// 表示中の標識の軌道線1本の識別情報と、描かれている ECI 点列。
export interface VisibleOrbitSlotLine {
  readonly key: string;
  readonly ownerKeys: readonly string[];
  readonly points: readonly Vec3[];
}

export class OrbitSlotLinesView {
  // 線ごとの曲線。鍵は宣言の key(標識の id)。
  private readonly curves: GuideCurveSet;
  // 直近に同期した宣言の列。
  private displays: readonly OrbitSlotLineDisplay[] = [];

  // 線を足す先のシーンを受ける。
  public constructor(scene: THREE.Scene) {
    this.curves = new GuideCurveSet(scene);
  }

  // このフレームに描く線を反映する。宣言に無い線は描画資源ごと解放されるので、
  // 何も描かないフレームには空の列を渡す。
  public sync(displays: readonly OrbitSlotLineDisplay[], camera: CameraFrame): void {
    if (displays !== this.displays) {
      this.curves.retainOnly(displays);
      this.displays = displays;
    }
    for (const display of displays) this.curves.curveFor(display.key, display.style).sync(display, camera);
  }

  // 表示中の線を所属先の識別情報付きで返す(1本も描いていない間は空)。sampleCount は
  // 1本を点列へ落とす分割数で、描かれる線の細かさとは独立。
  public visibleLines(sampleCount: number): readonly VisibleOrbitSlotLine[] {
    const visible: VisibleOrbitSlotLine[] = [];
    for (const display of this.displays) {
      // 折れ線として引けない2点未満の線は除く。
      const points = this.curves.samplePoints(display.key, sampleCount);
      if (points.length < 2) continue;
      visible.push({ key: display.key, ownerKeys: display.ownerKeys, points });
    }
    return visible;
  }

  // 全ての曲線をシーンから外して破棄する。
  public dispose(): void {
    this.curves.dispose();
    this.displays = [];
  }
}
