import { KEY_MAPPING as K } from '../input-devices/key-mapping';
import type { StageResult } from '../game/stages/stage-types';
import type { HudShell } from '../hud-kit/hud-shell';
import type { OverlayHandle } from '../hud-kit/overlay-manager';
import { injectOnce } from '../hud-kit/inject-style';
import { injectCommonUiStyle } from '../hud-kit/style/common-ui-style';
import { Button } from '../hud-kit/widgets';
import { RESULT_SCREEN_STYLE } from './result-screen-style';

// 決着した周回の次(再出撃かタイトルへ戻るか)を決める契約。
export interface RunTransitions {
  restart(): void;
  returnToTitle(): void;
}

// 結果画面(#hud-result)の表示と OverlayManager 登録を担う。次に何をするかは注入された
// transitions が決める。ESC・外側クリックでは閉じない — 登録するのは入力ゲート
// (タッチパッドの解放・背景入力の遮断)のためで、実際に閉じるのは close() の呼び出しだけ。
export class ResultScreen implements OverlayHandle {
  private readonly element: HTMLElement;

  // 結果画面の要素と振る舞いを組む。画面への表示は show() が行う。
  public constructor(
    private readonly shell: HudShell,
    private readonly transitions: RunTransitions,
  ) {
    injectCommonUiStyle();
    injectOnce('result-screen-style', RESULT_SCREEN_STYLE);
    this.element = document.createElement('div');
    this.element.id = 'hud-result';
  }

  // OverlayHandle 実装。target が結果画面の内部かどうかを返す。
  public contains(target: Node): boolean {
    return this.element.contains(target);
  }

  // 何も表示していない状態で呼んでも安全。
  public close(): void {
    this.element.style.display = 'none';
    this.element.style.pointerEvents = 'none';
    this.shell.overlayManager.close('result');
  }

  // result の内容で結果画面を組み立てて表示する。
  public show(result: StageResult): void {
    const e = this.element;
    // 勝敗に応じたクラスと文言で中身を組み立てる。
    e.className = result.win ? 'win' : 'lose';
    e.style.display = 'flex';
    e.style.pointerEvents = 'auto';
    e.innerHTML = `
      <h1></h1>
      <div class="detail ui-surface-focus"></div>
      <div class="result-actions" role="group" aria-label="結果画面の操作"></div>`;
    e.querySelector('h1')!.textContent = result.title ?? (result.win ? 'MISSION COMPLETE' : 'SHIP LOST');
    e.querySelector('.detail')!.innerHTML = result.detailHtml;
    const actions = e.querySelector<HTMLElement>('.result-actions')!;
    actions.appendChild(new Button(
      `[${K.restart.label}] キーまたはタップで再出撃`, () => this.transitions.restart(), undefined, 'primary',
    ).element);
    actions.appendChild(new Button(
      'タイトル画面に戻る', () => this.transitions.returnToTitle(), undefined, 'secondary',
    ).element);
    // 背景入力を遮断する入力ゲートとして登録する。
    this.shell.overlayManager.open('result', this.element, this, {
      kind: 'modal', closeOnEscape: false, closeOnOutsideClick: false, gatesInput: true,
    });
  }
}
