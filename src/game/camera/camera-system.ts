// 2台のカメラ視点を入力命令と表示用 Viewpoint へ結び、ガンサイトと画角遷移を重ねる。
import type { Input } from '../../input-devices/input';
import { KEY_MAPPING as K } from '../../input-devices/key-mapping';
import { rayThroughScreen, type Viewpoint } from '../../math/projection';
import { lerp } from '../../math/scalar';
import type { Quat } from '../../math/quat';
import type { Vec3 } from '../../math/vec3';
import { v3 } from '../../math/vec3';
import { bodyAnchorSource } from '../../physics/attractor';
import type { FrameAnchorSource } from '../../physics/frame';
import type { Viewport } from '../../render/viewport';
import type { CelestialBodies } from '../celestial/celestial-bodies';
import type { AnchorEntities } from '../frame-anchors';
import type { Controllable } from '../dynamic/entity/controllable';
import type { Ray } from '../../math/ray';
import type { HudLayers } from '../hud/hud-layers';
import type { ViewMode } from '../view/view-mode';
import type { CameraCommands } from '../viewer/camera-commands';
import { COMBAT_CAMERA_FOV, type CameraFrameSamples, type CameraSelectionSource } from '../viewer/camera-selection';
import type { CameraFrameSample, FocusCameraSource } from '../viewer/focus-camera-selection';
import { focusPoint, focusTargetId, type FocusTarget } from '../viewer/focus-target';
import type { ViewSelectionSource } from '../viewer/view-selection';
import { cameraKeyOf } from './camera-key';
import { cameraOperation } from './camera-operator';
import { CameraRig } from './camera-rig';
import type { FocusCandidate } from './focus-derivation';
import { GunsightCamera } from './gunsight-camera';
import { HitShake, shakenViewpoint } from './hit-shake';

const ZOOM_LERP_RATE = 9; // ガンサイトとの画角遷移の追従速度 [1/s]

export class CameraSystem {
  private readonly combatRig: CameraRig;
  private readonly mapRig: CameraRig;
  private readonly gunsightCamera: GunsightCamera;
  private readonly viewResetButton: HTMLElement | null;
  private samples: CameraFrameSamples;
  private zoomRequested = false;
  private useGunsight = false;
  private combatViewpoint: Viewpoint;
  // 被弾の瞬間に視点へ掛ける揺れ(SPEC CAMERA.md「6. 被弾の揺れ」)。
  private readonly hitShake = new HitShake();
  private lastShakeMs = 0;
  // 「被弾で画面を揺らす」設定。表示導出の側がフレームごとに写す。
  public hitShakeEnabled = true;
  private transitionStartFov = COMBAT_CAMERA_FOV;
  private transitionTargetFov = COMBAT_CAMERA_FOV;
  private transitionStartMs = 0;

  private get view(): ViewMode { return this.viewSelection.current; }
  private get activeSource(): FocusCameraSource { return this.cameraSelection.camera(this.view); }
  public get activeFocus(): FocusTarget { return this.activeSource.focus; }
  // 表示中のビュー・照準・注視対象から作る、カメラの同一性の鍵。
  public get cameraKey(): string {
    return cameraKeyOf(
      this.view, this.view === 'combat' && this.useGunsight, focusTargetId(this.activeSource.focus) ?? null,
    );
  }
  // 表に出ているビューの注視の対象の姿勢(ECI)。姿勢を持たない対象(天体・固定点)では null。
  public get focusAttitude(): Quat | null { return this.sample(this.view).attitude; }
  // 表に出ているビューの視点。
  public get activeViewpoint(): Viewpoint {
    return this.view === 'map' ? this.mapRig.viewpoint : this.combatViewpoint;
  }
  public get activeCameraPos(): Vec3 { return this.activeViewpoint.position; }
  public get mapResolvedFocus(): Vec3 { return this.mapRig.resolvedFocus; }
  public get zoomActive(): boolean { return this.view === 'combat' && this.zoomRequested; }
  public get clipFovDeg(): number { return this.activeSource.fov; }
  public get clipDistance(): number { return this.activeSource.distance; }
  // 表に出ているビューの注視点の速度。定まらなければ 0。
  public get focusVelocity(): Vec3 {
    const velocity = this.view === 'map' ? this.mapRig.focusVelocity : this.combatRig.focusVelocity;
    return velocity ?? v3();
  }

  // 2台のリグと入力ハンドラを構成する。
  public constructor(
    hud: Pick<HudLayers, 'root'>,
    private readonly celestialBodies: CelestialBodies,
    private readonly cameraSelection: CameraSelectionSource,
    private readonly commands: CameraCommands,
    private readonly viewSelection: Pick<ViewSelectionSource, 'current'>,
    private readonly anchorEntities: Pick<AnchorEntities, 'attitudeOf'>,
    viewport: Viewport,
  ) {
    this.combatRig = new CameraRig(celestialBodies);
    this.mapRig = new CameraRig(celestialBodies);
    // 初回 sampleProgress までの初期フレーム値として、空の天体アンカーを割り当てる。
    const initialAnchors = bodyAnchorSource([], 0);
    const initialSample: CameraFrameSample = {
      displayTime: 0,
      frameAnchors: initialAnchors,
      attitude: null,
      referenceUp: v3(0, 1, 0),
      lostFocus: null,
    };
    this.samples = { combat: initialSample, map: initialSample };
    this.combatViewpoint = {
      position: v3(),
      up: v3(0, 1, 0),
      lookTarget: v3(),
      fovDeg: COMBAT_CAMERA_FOV,
      aspect: viewport.width / viewport.height,
    };
    this.gunsightCamera = new GunsightCamera(viewport);
    // HUD の視点リセットボタンを、表に出ているビューのリセットへ繋ぐ。
    this.viewResetButton = hud.root.querySelector('#hud-chase-reset') as HTMLElement | null;
    this.viewResetButton?.addEventListener('click', this.handleViewReset);
  }

  // 現在の進行値から、命令と導出が共有する2台分のフレーム材料を作る。
  public sampleProgress(displayTime: number, frameAnchors: FrameAnchorSource): CameraFrameSamples {
    // 注視対象の姿勢・基準の上方向・注視の見失いは、そのカメラの注視と導出器から引く。
    const sample = (source: FocusCameraSource, rig: CameraRig): CameraFrameSample => {
      const id = focusTargetId(source.focus);
      const base = { displayTime, frameAnchors };
      return {
        ...base,
        attitude: id === null ? null : this.anchorEntities.attitudeOf(id, displayTime),
        referenceUp: rig.referenceUp(base),
        lostFocus: rig.lostFocus,
      };
    };
    // 入力の命令と導出が同じ材料を読むよう、2台ぶんを持っておく。
    this.samples = {
      combat: sample(this.cameraSelection.combat, this.combatRig),
      map: sample(this.cameraSelection.map, this.mapRig),
    };
    return this.samples;
  }

  // view のカメラの、直近の sampleProgress が作った材料。
  public sample(view: ViewMode): CameraFrameSample {
    return view === 'map' ? this.samples.map : this.samples.combat;
  }

  // 表に出ているビューの視点から、画面位置を通るレイ。
  public rayThroughScreen(clientX: number, clientY: number, viewport: Viewport): Ray {
    return screenRay(this.activeViewpoint, viewport, clientX, clientY);
  }

  // 建造対象の艦へ戦闘カメラを寄せる。positionEci を渡すと、船体中心を原点とする
  // 座標系へ焼き込んだ固定点を注視する。以後の orbit／zoom 操作は通常のカメラ命令が担う。
  public focusConstruction(shipId: string, radius: number, positionEci?: Vec3): void {
    this.commands.combat.setFocus(positionEci === undefined
      ? { kind: 'object', id: shipId }
      : this.shipPointFocus(shipId, positionEci));
    this.commands.combat.setDistance(Math.max(12, radius * 2.5));
  }

  // positionEci を、船体の位置を原点とする座標系へ焼き込んだ固定点フォーカスへ写す。
  private shipPointFocus(shipId: string, positionEci: Vec3): FocusTarget {
    const sample = this.samples.combat;
    const { frames } = this.celestialBodies;
    return focusPoint(
      frames, frames.frameOf(shipId, null), positionEci, sample.displayTime, sample.frameAnchors,
    );
  }

  // 入力を現在のビューの視点命令へ変換する。命令は同じフレームの進行先頭で適用される。
  public handleInput(input: Input, dt: number, viewport: Viewport, controlled: Controllable | null): void {
    const view = this.view;
    const commands = this.commands.camera(view);
    const sample = this.sample(view);
    // 中クリックは視点のリセット。
    input.takeMiddleClicks(() => {
      commands.reset(sample);
      return true;
    });
    // ガンサイトを覗いている間は、視点を動かす入力を止める。
    this.zoomRequested = input.down(K.gunsightZoom);
    const suppressMotion = view === 'combat' && this.zoomRequested && controlled?.fire != null;
    const operation = cameraOperation(input, dt, viewport, suppressMotion);
    // マップではロールのリセットを視点のリセットとして積む。
    if (operation.rollReset && view === 'map') this.commands.map.reset(this.samples.map);
    commands.applyInput(operation.input, sample);
  }

  // router から姿勢追従の単発入力を受け、現在のビューへ積む。
  public handleCommand(commandId: string): void {
    if (commandId !== K.followAttitudeToggle.code) return;
    this.commands.camera(this.view).toggleAttitudeFollow(this.sample(this.view));
  }

  // 視点状態と進行値から現在のビューの Viewpoint を導出する。
  public update(
    candidates: readonly FocusCandidate[],
    controlled: Controllable | null,
    viewport: Viewport,
    nowMs: number,
  ): void {
    if (this.view === 'map') {
      this.mapRig.update(this.cameraSelection.map, this.samples.map, candidates, viewport);
      return;
    }
    this.combatRig.update(this.cameraSelection.combat, this.samples.combat, candidates, viewport);
    this.useGunsight = this.zoomRequested && controlled?.fire != null;
    if (this.useGunsight && controlled !== null) this.gunsightCamera.update(controlled, viewport);
    const target = this.useGunsight ? this.gunsightCamera.viewpoint : this.combatRig.viewpoint;
    this.combatViewpoint = { ...target, fovDeg: this.transitionFov(target.fovDeg, nowMs) };
    // 被弾の揺れは表示の視点にだけ掛ける — 照準・機首の向きは艦の姿勢から読むので動かない。
    // ズーム中は画角の比で振幅を小さくする(SPEC CAMERA.md「6. 被弾の揺れ」)。
    const shakeDt = this.lastShakeMs === 0 ? 0 : Math.min(0.1, (nowMs - this.lastShakeMs) / 1000);
    this.lastShakeMs = nowMs;
    const shake = this.hitShakeEnabled ? this.hitShake.offset(shakeDt) : null;
    if (shake !== null) {
      const amp = this.useGunsight ? target.fovDeg / COMBAT_CAMERA_FOV : 1;
      this.combatViewpoint = shakenViewpoint(this.combatViewpoint, shake, amp);
    }
  }

  // 被弾の瞬間に視点の揺れを立てる。表示側が出来事から呼ぶ。
  public kickHitShake(): void { this.hitShake.kick(); }

  // 視点リセットボタンへ登録したハンドラを解除する。
  public dispose(): void {
    this.viewResetButton?.removeEventListener('click', this.handleViewReset);
  }

  // 実時刻から指数遷移を評価し、フレーム刻みに依存しない画角を返す。
  private transitionFov(targetFov: number, nowMs: number): number {
    if (targetFov !== this.transitionTargetFov) {
      this.transitionStartFov = this.fovAt(nowMs);
      this.transitionTargetFov = targetFov;
      this.transitionStartMs = nowMs;
    }
    return this.fovAt(nowMs);
  }

  // 実時刻 nowMs [ms] における遷移中の画角 [deg]。
  private fovAt(nowMs: number): number {
    const elapsedSec = Math.max(0, nowMs - this.transitionStartMs) / 1000;
    const remain = Math.exp(-ZOOM_LERP_RATE * elapsedSec);
    return lerp(this.transitionTargetFov, this.transitionStartFov, remain);
  }

  // 視点リセットボタンの押下を、表に出ているビューのリセットの命令として積む。
  private readonly handleViewReset = (event: MouseEvent): void => {
    event.stopPropagation();
    this.commands.camera(this.view).reset(this.sample(this.view));
  };
}

// camera update 後の Viewpoint と同じ CSS pixel viewport から world ray を組む。
export function screenRay(viewpoint: Viewpoint, viewport: Viewport, clientX: number, clientY: number): Ray {
  return rayThroughScreen(viewpoint, clientX, clientY, viewport.width, viewport.height);
}
