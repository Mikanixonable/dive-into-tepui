// 戦闘ビューの「カメラ」パネル。回転モード切替と、視点の姿勢追従の切替を表示する。
// 視点追従はカメラの問いなので艦パネルではなくここに置く(UI-DESIGN.md §8)。
import { KEY_MAPPING as K } from '../../../input-devices/key-mapping';
import { Button } from '../../../hud-kit/widgets';
import { CameraRotationModeControl, type CameraRotationModeCommands } from './camera-rotation-mode-control';
import { hudRail } from '../hud-rail';
import { PanelChrome, configurePanelRegion, type PanelCollapse } from '../panel-chrome';
import type { CameraRotationMode } from '../../viewer/camera-orientation';

// 戦闘カメラパネルの操作を受け付けるインターフェース。姿勢追従の切替は、
// G キーと同じ toggleAttitudeFollow 命令へ返す(サンプルは FrameControls が渡す)。
export interface CombatCameraCommands extends CameraRotationModeCommands {
  toggleAttitudeFollow(): void;
}

export class CombatCameraPanel {
  private readonly chrome: PanelChrome;
  private readonly rotationModeControl: CameraRotationModeControl;
  private readonly followButton: Button;

  // panelRoot はパネル自身の設置先。collapse は折りたたみトグルの配線役。
  public constructor(
    panelRoot: HTMLElement, collapse: PanelCollapse, commands: CombatCameraCommands,
    initialMode: CameraRotationMode,
    initialFollowsAttitude: boolean,
  ) {
    // 殻は常設パネルと同じ PanelChrome。見出しの体裁はフレーム系のまま
    // (frame-controls-style.ts が .ui-head へ寄せる)。
    this.chrome = new PanelChrome(
      hudRail(panelRoot, 'left'), collapse, 'hud-combat-camera-controls', 'CAM', 'CAMERA BASIS',
    );
    configurePanelRegion(this.chrome);
    this.chrome.el.classList.add('hud-frame-controls', 'editorial-control-sheet', 'hud-frame-controls-compact');
    this.chrome.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.rotationModeControl = new CameraRotationModeControl(commands, initialMode);
    this.chrome.body.appendChild(this.rotationModeControl.element);
    this.followButton = new Button(
      '視点追従', () => commands.toggleAttitudeFollow(),
      undefined, ['dense', 'secondary'], K.followAttitudeToggle.label,
    );
    this.followButton.element.classList.add('camera-attitude-follow');
    this.followButton.element.title = '視点のRCS追従を切り替える';
    this.followButton.element.setAttribute('aria-label', `視点追従、キー ${K.followAttitudeToggle.label}`);
    this.followButton.element.setAttribute('aria-keyshortcuts', K.followAttitudeToggle.label);
    this.followButton.setOn(initialFollowsAttitude);
    this.chrome.body.appendChild(this.followButton.element);
  }

  // 現在の回転モードと姿勢追従の状態をトグル・ボタンへ反映する。
  public sync(mode: CameraRotationMode, followsAttitude: boolean): void {
    this.rotationModeControl.sync(mode);
    this.followButton.setOn(followsAttitude);
  }

  // パネル要素を片付ける。
  public dispose(): void {
    this.chrome.dispose();
  }
}
