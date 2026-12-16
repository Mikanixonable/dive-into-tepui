// 戦闘ビュー専用のフレーム処理と遷移フック(ViewFrame の具象)。
import { pickCombatEntityAtPoint, pickShipModuleAtPoint } from '../pickable/combat-pick';
import { isModularShip } from '../ship/modular-ship';
import { isUsableConstructionDock } from '../ship/construction-dock';
import type { ConstructionEntry } from '../ship/ship-construction-entry';
import type { PlanGuide } from '../plan/plan-guide';
import type { Input } from '../../input-devices/input';
import type { TouchControls } from '../hud/touch-controls';
import type { EntityRoster } from '../dynamic/entity-registry';
import type { ObjectWindows } from '../pickable/object-windows';
import type { PresentationCelestialLabels, PresentationTargetSelection } from '../presentation-ports';
import type { ControlSelection } from '../control-selection';
import type { PlanPath } from '../plan/plan-path';

import type { DisplayWindow } from '../display-window-controller';
import type { CameraFrame } from '../../render/camera/camera-frame';
import type { ViewFrame } from './view-frame';
import type { ObjectPickable } from '../pickable/object-pickable';
import { objectPickableOf } from '../pickable/object-pickable';
import type { PerfCounts } from '../perf-counts';

export class CombatFrame implements ViewFrame {
  public constructor(
    private readonly input: Input,
    private readonly targeter: PresentationTargetSelection,
    private readonly objectWindows: ObjectWindows,
    private readonly roster: EntityRoster,
    private readonly celestialMarkers: PresentationCelestialLabels,
    private readonly touchControls: TouchControls | null,
    private readonly controlSelection: ControlSelection,
    private readonly planPath: PlanPath,
    private readonly planGuide: PlanGuide,
    private readonly constructionEntry: ConstructionEntry,
  ) {}

  public readonly pickables: readonly ObjectPickable[] = [];
  public readonly visibilityPolicy = null;
  public readonly planEditor = null;

  // マップの計測値は、戦闘ビューでは常に 0。
  public perfCounts(): Pick<PerfCounts, 'view' | 'mapItems' | 'mapLabels'> {
    return { view: 'combat', mapItems: 0, mapLabels: 0 };
  }

  public onEnter(): void {}

  public onLeave(): void {}

  public handleCommand(): void {}

  public updateActions(): void {}

  // 照準キーとポインタ入力をルーティングする。操作対象がいなければ照準先が無いので何もしない。
  public handlePointer(camera: CameraFrame): void {
    const controlled = this.controlSelection.current;
    if (!controlled) return;
    this.targeter.handleTargetSelect(controlled, camera.project, camera.viewport);
    // 左クリックは、当たったモジュールが使用可能な建造ドックなら建造を始める。それ以外は消費しない。
    this.input.takeClicks((p) => {
      if (!isModularShip(controlled) || !controlled.motion.alive) return false;
      const hit = pickShipModuleAtPoint(controlled, camera.viewpoint, p.x, p.y, camera.viewport);
      if (hit === null || !isUsableConstructionDock(hit)) return false;
      this.constructionEntry.startAt(controlled, hit.id);
      return true;
    });
    // 右クリックは実体に当たればそのプロパティウィンドウを、外れれば空域メニューを開く。
    this.input.takeRightClicks((p) => {
      const hit = pickCombatEntityAtPoint(
        this.roster, camera.viewpoint, camera.project, p.x, p.y, camera.viewport);
      const inspected = hit ? objectPickableOf(hit) : null;
      if (inspected) this.objectWindows.open(p.x, p.y, inspected);
      else this.objectWindows.openEmptySpaceMenu(p.x, p.y);
      return true;
    });
  }

  public update(): void {}

  // 天体ラベルはマップ専用の表示なので、戦闘ビューの間は畳んでおく。
  public syncLabels(_displayWindow: DisplayWindow, _camera: CameraFrame, nowMs: number): void {
    this.celestialMarkers.hideLabels(nowMs);
  }

  // 戦闘ビュー専用の常設表示(タッチのモードボタン・ノード実行ガイド)。
  public syncPanels(displayWindow: DisplayWindow, camera: CameraFrame, nowMs: number): void {
    const controlled = this.controlSelection.current;
    if (controlled) {
      this.touchControls?.syncModeButtons(
        controlled.throttle.rcsDamp, controlled.fineAttitude, controlled.throttle.progradeHold,
        (key) => controlled.throttle.isThrustLatched(key),
      );
    }
    this.planGuide.sync(controlled, displayWindow.simTime, camera, this.planPath, nowMs);
  }

  public dispose(): void {}
}
