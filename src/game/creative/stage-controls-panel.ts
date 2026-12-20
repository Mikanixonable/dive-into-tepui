// クリエイティブモードの「ステージ操作」パネル: 補給・波状攻撃のトグルと、手動スポーンの入力
// (距離・敵の形状/色)の DOM と UI 状態を持ち、確定した値をコールバックで知らせる。
import { Button, Pulldown, ToggleSwitch, ValueInput } from '../../hud-kit/widgets';
import { PanelChrome, configurePanelRegion, type PanelCollapse } from '../hud/panel-chrome';

const STAGE_CONTROL_ENEMY_COLORS = [
  [0xff4a3d, '赤'], [0xff7a2d, '橙'], [0xe0409f, '桃'], [0xbf3dff, '紫'], [0x3dc6ff, '青'],
] as const;

// パネル操作の受け手。確定した値を所有者へ知らせる。
interface StageControlsPanelCallbacks {
  readonly onToggleAmmoResupply: (on: boolean) => void;
  readonly onToggleRcsFuelResupply: (on: boolean) => void;
  readonly onToggleWaveAttack: (on: boolean) => void;
  readonly onAddMagazine: () => void;
  readonly onRefillFuel: () => void;
  readonly onRefillBaseFuel: () => void;
  readonly onSpawnDistanceChange: (distanceM: number) => void;
  readonly onSpawnEnemy: (colorValue: string) => void;
}

export class StageControlsPanel {
  public readonly element: HTMLElement;
  private readonly chrome: PanelChrome;
  // setShipRequiredButtonsEnabled がまとめて有効/無効を切り替える対象。
  private readonly shipRequiredButtons: readonly Button[];

  // 入力欄が無効値を弾いたときに直前の有効値へ戻すための保持値。
  private spawnDistance: number;

  // 各引数はパネルの初期値。以後の変更は callbacks で知らせる。
  // parent はパネル自身の設置先、collapse は折りたたみトグルの配線役。
  public constructor(
    parent: HTMLElement, collapse: PanelCollapse,
    ammoResupplyEnabled: boolean, rcsFuelResupplyEnabled: boolean, waveAttackEnabled: boolean,
    initialSpawnDistance: number,
    private readonly callbacks: StageControlsPanelCallbacks,
  ) {
    this.spawnDistance = initialSpawnDistance;

    // 殻は常設パネルと同じ PanelChrome。パネル独自の「コンパクト表示」トグルは
    // 殻の折りたたみへ置き換える(UI-DESIGN.md §5: レールパネルは畳める。既定は展開)。
    this.chrome = new PanelChrome(parent, collapse, 'hud-stage-controls', 'LAB', 'CREATIVE CONTROL');
    configurePanelRegion(this.chrome);
    this.chrome.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    const body = this.chrome.body;
    body.classList.add('stage-controls-body');
    // 初期状態は隠す。戦闘ビューでの表示は所有者(creative-stage.ts の sync)が決める。
    this.chrome.setHidden(true);
    this.element = this.chrome.el;

    // 補給・波状攻撃・手動スポーンの各セクションを body へ組み込む。
    const generalControls = this.buildGeneralControls(
      body, ammoResupplyEnabled, rcsFuelResupplyEnabled, waveAttackEnabled,
    );
    const enemy = this.buildEnemySection();
    body.appendChild(enemy.element);
    this.shipRequiredButtons = [...generalControls.shipRequiredButtons, enemy.spawnButton];
  }

  // 折りたたみ配線の購読をやめ、パネル要素を取り除く。
  public dispose(): void {
    this.chrome.dispose();
  }

  // 操作艦の有無に応じて、操作艦を必要とするボタンをまとめて有効/無効にする。
  public setShipRequiredButtonsEnabled(enabled: boolean): void {
    for (const button of this.shipRequiredButtons) button.setEnabled(enabled);
  }

  // 補給2種・波状攻撃のトグルと、敵のスポーン距離入力を body へ足す。
  // 操作艦を必要とするボタンは、無効化の管理へ回せるよう返す。
  private buildGeneralControls(
    body: HTMLElement, ammoResupplyEnabled: boolean, rcsFuelResupplyEnabled: boolean, waveAttackEnabled: boolean,
  ): { shipRequiredButtons: readonly Button[] } {
    const ammoResupplyToggle = new ToggleSwitch('弾薬の自動投入', (on) => this.callbacks.onToggleAmmoResupply(on));
    ammoResupplyToggle.setOn(ammoResupplyEnabled);
    body.appendChild(ammoResupplyToggle.element);
    const rcsFuelResupplyToggle = new ToggleSwitch('RCS燃料の自動投入', (on) => this.callbacks.onToggleRcsFuelResupply(on));
    rcsFuelResupplyToggle.setOn(rcsFuelResupplyEnabled);
    body.appendChild(rcsFuelResupplyToggle.element);
    const waveAttackToggle = new ToggleSwitch('敵の波状攻撃', (on) => this.callbacks.onToggleWaveAttack(on));
    waveAttackToggle.setOn(waveAttackEnabled);
    body.appendChild(waveAttackToggle.element);
    const addMagazineButton = new Button('チェーンにマガジンを1つ追加', () => this.callbacks.onAddMagazine());
    body.appendChild(addMagazineButton.element);
    const refillFuelButton = new Button('RCS燃料を満タンにする', () => this.callbacks.onRefillFuel());
    body.appendChild(refillFuelButton.element);
    const refillBaseFuelButton = new Button('基地の燃料を満タンにする', () => this.callbacks.onRefillBaseFuel());
    body.appendChild(refillBaseFuelButton.element);
    const shipRequiredButtons = [addMagazineButton, refillFuelButton];

    // 手動スポーンが使う距離の入力欄。無効値は直前の有効値へ戻す。
    const spawnDistanceWrapper = document.createElement('label');
    spawnDistanceWrapper.className = 'stage-control-select';
    const spawnDistanceTitle = document.createElement('span');
    spawnDistanceTitle.textContent = '敵のスポーン距離 (m)';
    spawnDistanceWrapper.appendChild(spawnDistanceTitle);
    const spawnDistanceInput = new ValueInput({ type: 'number', min: 0, step: 1 }, (text) => {
      const distance = Number(text);
      if (Number.isFinite(distance) && distance >= 0) {
        this.spawnDistance = distance;
        this.callbacks.onSpawnDistanceChange(distance);
      }
      spawnDistanceInput.setValue(String(this.spawnDistance));
    });
    spawnDistanceInput.setValue(String(this.spawnDistance));
    spawnDistanceWrapper.appendChild(spawnDistanceInput.element);
    body.appendChild(spawnDistanceWrapper);
    return { shipRequiredButtons };
  }

  // 敵の色選択とスポーンボタンをまとめたセクションを組み立てる。敵はすべて組み立て型で、
  // 形状は seed の手続き生成で選ぶものがないので、色だけを選ばせる。
  private buildEnemySection(): { element: HTMLElement; spawnButton: Button } {
    const section = document.createElement('div');
    section.className = 'stage-control-section';
    section.setAttribute('aria-label', '敵のスポーン');
    const title = document.createElement('div');
    title.className = 'stage-control-section-title';
    title.textContent = '敵';
    section.appendChild(title);
    // 組み立て型の外観は色で選ぶ。
    const colorSelect = buildColorSelect('敵の色', STAGE_CONTROL_ENEMY_COLORS);
    section.appendChild(colorSelect.wrapper);
    const spawnButton = new Button('敵をスポーン', () => this.callbacks.onSpawnEnemy(colorSelect.getValue()));
    section.appendChild(spawnButton.element);
    return { element: section, spawnButton };
  }
}

// ラベル付きのドロップダウン選択を組み立てて返す。値は選び直した時点ではなくスポーンの
// 押下時に読むため、Pulldown の即時通知で直近の選択を保持しておく。
function buildColorSelect<T extends number>(
  label: string, items: readonly (readonly [T, string])[],
): { readonly wrapper: HTMLElement; getValue: () => string } {
  let current: T = items[0]![0];
  const pulldown = new Pulldown(label, [{ items, description: label }], null, ([value]) => {
    if (value !== undefined) current = value;
  });
  pulldown.element.classList.add('stage-control-select');
  return { wrapper: pulldown.element, getValue: () => String(current) };
}
