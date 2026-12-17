// 常設 VESSEL パネル(#hud-vessel-status)の同期: 主燃料・RCS燃料・出力・動圧・太陽電池パドル・放熱板・
// RCS制動・微調整・進行方向ホールド。操作対象が無ければ隠す。
// 姿勢リセット/ターゲット選択の2操作と、タッチ時のみのスロットル段は、
// キー押下と同じ経路で発火するボタンとしてここに持つ — タッチでも到達できるようにするための、
// キー入力の代替 UI。視点追従はカメラの問いなので戦闘カメラパネルに、弾薬は武装の帯に置く(UI-DESIGN.md §8)。
import { KEY_MAPPING as K } from '../../../input-devices/key-mapping';
import { Button, Meter, SegmentedControl } from '../../../hud-kit/widgets';
import { applyAlarmLevel, worstAlarmLevel, type AlarmLevel } from '../../../hud-kit/alarm-level-ui';
import { createKeyCap } from '../../../hud-kit/dom-elements';
import { setReadout } from '../../../hud-kit/dom-elements';
import { setStatePip } from '../../../hud-kit/dom-elements';
import { fmtPercent } from '../../../hud-kit/format';
import { clamp } from '../../../math/scalar';
import {
  DYNAMIC_PRESSURE_CAUTION_RATIO, DYNAMIC_PRESSURE_WARNING_RATIO, FUEL_CAUTION_RATIO, FUEL_WARNING_RATIO,
  dynamicPressureAlarmLevel, fuelAlarmLevel,
} from '../../alarm-level';
import { SyncThrottle } from '../../../hud-kit/sync-throttle';
import type { PanelChrome } from '../panel-chrome';
import type { HudEls, HudElId } from '../hud-els';
import type { KeyBinding } from '../../../input-devices/key-mapping';
import type { RadiatorSide } from '../../player/radiator';
import type { SolarSide } from '../../player/power';
import { THROTTLE_LEVELS, THROTTLE_LABELS } from '../../player/throttle';
import { MAX_DYN_PRESSURE } from '../../player/aero-load';

const SYNC_INTERVAL_MS = 100;

// 展開物1枚ぶんの展開度(0〜1)と損耗度(0〜1)。損耗を持たない太陽電池パドルでは wear は 0。
interface DeployState {
  readonly deploy: number;
  readonly wear: number;
}

// VESSEL パネルが1フレームに表示する値と、ボタン操作のコールバック。
export interface VesselPanelViewModel {
  readonly rcsDamp: boolean;
  readonly throttleIdx: number;
  // 大気を受けない操作対象では null。
  readonly dynamicPressurePa: number | null;
  readonly fineAttitude: boolean;
  readonly progradeHold: boolean;
  // 主推進燃料の残量と容量。RCS/主の区別を持たない操作対象では全推進剤。
  readonly mainFuel: number;
  readonly maxMainFuel: number;
  // RCS 燃料の残量と容量。区別を持たない操作対象では mainFuel と同じ値。
  readonly rcsFuel: number;
  readonly maxRcsFuel: number;
  // 太陽電池パドル・放熱板を積んでいない操作対象では null。片側だけを積む船では、
  // 積んでいない側が null になる。
  readonly solar: Record<SolarSide, DeployState | null> | null;
  readonly radiator: Record<RadiatorSide, DeployState | null> | null;
  // 冷却ダンプが流し中かどうか。冷却回路を持たない操作対象では null。
  readonly coolingDumpRunning: boolean | null;
  // 操作対象の船体に使える建造ドックがある間だけ非 null。押すと建造を始める。
  readonly startConstruction: (() => void) | null;
  // キー入力と同じ経路で発火する代替操作。
  tapKey(key: KeyBinding): void;
  toggleSolar(side: SolarSide): void;
  toggleRadiator(side: RadiatorSide): void;
  toggleCoolingDump(): void;
}

const THROTTLE_KEYS: readonly KeyBinding[] = [K.throttleLow, K.throttleMid, K.throttleHigh, K.throttleMax];
const RADIATOR_HIGH_WEAR = 0.5;

// side を「左(+X)/右(-X)」ラベルとショートカットキーへ対応させる。
// (機体の+Zが前なので、後ろから見ると+Xは左になる)
const RADIATOR_UI: Record<RadiatorSide, { label: string; key: string }> = {
  up: { label: '左', key: K.radiatorDeployLeft.label },
  down: { label: '右', key: K.radiatorDeployRight.label },
};

const SOLAR_UI: Record<SolarSide, { label: string; key: string }> = {
  up: { label: '左', key: K.solarDeployLeft.label },
  down: { label: '右', key: K.solarDeployRight.label },
};

// 行の中のバー1本ぶんの表示要素(メーター・右寄せの値)。
interface VesselMeterDom {
  readonly meter: Meter;
  readonly value: HTMLElement;
}

// 展開部品のボタンごとの表示条件を決める純粋関数。装備していない側のボタンだけ畳み、区画は
// どちらか一方でも装備していれば残す。両方なければ区画ごと畳む。群単位の有無だけでは片側だけの
// 船を表せないため、側ごとの有無を引数に取る。
export function deployGroupVisibility(
  hasSolarUp: boolean,
  hasSolarDown: boolean,
  hasRadiatorUp: boolean,
  hasRadiatorDown: boolean,
): {
  readonly showSolarUp: boolean;
  readonly showSolarDown: boolean;
  readonly showRadiatorUp: boolean;
  readonly showRadiatorDown: boolean;
  readonly showContainer: boolean;
} {
  return {
    showSolarUp: hasSolarUp,
    showSolarDown: hasSolarDown,
    showRadiatorUp: hasRadiatorUp,
    showRadiatorDown: hasRadiatorDown,
    showContainer: hasSolarUp || hasSolarDown || hasRadiatorUp || hasRadiatorDown,
  };
}

// 展開ボタン1つぶんの表示要素。name は部品名と左右(読み上げ名の前半)で、last* は、変わったときだけ
// 書き直すための直近の表示値。
interface DeployButtonDom {
  readonly button: Button;
  readonly name: string;
  readonly fill: HTMLElement;
  readonly state: HTMLElement;
  lastText: string;
  lastFillWidth: string;
  lastFillColor: string;
}

export class VesselPanel {
  private readonly throttle = new SyncThrottle(SYNC_INTERVAL_MS);
  // 直近の sync で受け取った状態。ボタン押下はフレーム外で発生するため、現在のコールバックをここから取得する。
  private view: VesselPanelViewModel | null = null;
  private readonly constructionRow: HTMLElement;
  private readonly throttleControl: SegmentedControl<number>;
  private readonly throttleMeter: VesselMeterDom;
  private readonly qdynMeter: VesselMeterDom;
  private readonly mainFuelMeter: VesselMeterDom;
  private readonly rcsFuelMeter: VesselMeterDom;
  private readonly solarButtons: Record<SolarSide, DeployButtonDom>;
  private readonly radiatorButtons: Record<RadiatorSide, DeployButtonDom>;
  private readonly coolingDumpButton: Button;

  // els が指す DOM の中へ、計器のバー・代替操作ボタン・展開ボタンを組み込む。
  // chrome はパネル外枠で、表示/非表示はその setHidden だけが決める。
  public constructor(private readonly els: HudEls, private readonly chrome: PanelChrome) {
    this.throttleMeter = this.buildMeter('throttle-meter', 'throttle-value', '並進出力');
    this.qdynMeter = this.buildMeter('qdyn-gauge', 'qdyn-value', '動圧');
    this.qdynMeter.meter.setMarks(DYNAMIC_PRESSURE_CAUTION_RATIO, DYNAMIC_PRESSURE_WARNING_RATIO);
    this.mainFuelMeter = this.buildMeter('main-fuel-meter', 'main-fuel-value', '主燃料');
    this.rcsFuelMeter = this.buildMeter('rcs-fuel-meter', 'rcs-fuel-value', 'RCS 燃料');
    // 警報の閾値を持つ量(動圧・RCS燃料)だけ、危険境界を示す目盛りを持たせる。
    this.rcsFuelMeter.meter.setMarks(FUEL_CAUTION_RATIO, FUEL_WARNING_RATIO);
    this.constructionRow = this.els.get('vessel-construction-row');
    this.coolingDumpButton = this.buildActionButtons();
    this.throttleControl = this.buildThrottleControl();
    const deployContainer = this.els.get('vessel-deploy-controls');
    this.solarButtons = this.buildSolarButtons(deployContainer);
    this.radiatorButtons = this.buildRadiatorButtons(deployContainer);
  }

  // 行の中のメーターを gaugeId の要素へ差し込み、値を書く要素 valueId と組にして返す。
  private buildMeter(gaugeId: HudElId, valueId: HudElId, label: string): VesselMeterDom {
    const meter = new Meter(label);
    this.els.get(gaugeId).appendChild(meter.element);
    return { meter, value: this.els.get(valueId) };
  }

  // 建造の入口(主操作のボタンと説明1行)と、F/T の代替操作ボタンを組み立てて
  // status-actions プレースホルダへ足す。建造の行は区画の先頭に置く。
  // 戻り値は冷却ダンプのトグルボタン。
  private buildActionButtons(): Button {
    const container = this.els.get('status-actions');
    const constructionButton = new Button(
      '建造', () => this.view?.startConstruction?.(),
      undefined, 'primary', K.constructionStart.label,
    );
    constructionButton.element.dataset.id = 'vessel-construction';
    constructionButton.element.title = '建造ドックから船体を組み替える';
    constructionButton.element.setAttribute('aria-label', `建造、キー ${K.constructionStart.label}`);
    constructionButton.element.setAttribute('aria-keyshortcuts', K.constructionStart.label);
    const note = document.createElement('p');
    note.className = 'vessel-construction-note';
    note.textContent = '建造ドックから船体を組み替えられます';
    this.constructionRow.append(constructionButton.element, note);
    // 操作名と割り当てキーをボタンに結び付ける。
    const addAction = (label: string, title: string, key: KeyBinding, isPrimary = false): Button => {
      const variants = isPrimary ? (['dense', 'primary'] as const) : (['dense', 'secondary'] as const);
      const button = new Button(label, () => this.view?.tapKey(key), undefined, variants, key.label);
      button.element.title = title;
      button.element.setAttribute('aria-label', `${label}、キー ${key.label}`);
      button.element.setAttribute('aria-keyshortcuts', key.label);
      container.appendChild(button.element);
      return button;
    };
    addAction('進行方向', 'プログレード姿勢リセット（機首を進行方向へ即座に向ける）', K.progradeReset);
    addAction('ターゲット', '照準に近い敵を第一ターゲットにする', K.targetSelect, true);
    // 冷却ダンプは状態を持つトグル操作。キー割り当ては持たず、押して流し/停止を反転する。
    const dumpButton = new Button('冷却ダンプ', () => this.view?.toggleCoolingDump(), undefined, 'dense');
    dumpButton.element.title = '主燃料を冷却回路へ流して外殻を冷やす（推力は出ない）';
    dumpButton.element.setAttribute('aria-label', '冷却ダンプ');
    container.appendChild(dumpButton.element);
    return dumpButton;
  }

  // スロットル 1-4 の SegmentedControl を組み立てて status-throttle-touch プレースホルダへ足す。
  // 表示可否は CSS(body.touch-ui-active)側が持つ — ここでは常に組む。
  private buildThrottleControl(): SegmentedControl<number> {
    const container = this.els.get('status-throttle-touch');
    const control = new SegmentedControl<number>(
      '推力段', THROTTLE_KEYS.map((key, i) => [i, key.label] as const),
      (index) => this.view?.tapKey(THROTTLE_KEYS[index]!),
    );
    container.appendChild(control.element);
    return control;
  }

  // 太陽電池パドル(左右)の展開/収納ボタン2つを組み立てる。
  private buildSolarButtons(container: HTMLElement): Record<SolarSide, DeployButtonDom> {
    return {
      up: this.buildDeployButton(container, 'パドル', SOLAR_UI.up, () => this.view?.toggleSolar('up')),
      down: this.buildDeployButton(container, 'パドル', SOLAR_UI.down, () => this.view?.toggleSolar('down')),
    };
  }

  // 放熱板(左右)の展開/収納ボタン2つを組み立てる。
  private buildRadiatorButtons(container: HTMLElement): Record<RadiatorSide, DeployButtonDom> {
    return {
      up: this.buildDeployButton(container, '放熱板', RADIATOR_UI.up, () => this.view?.toggleRadiator('up')),
      down: this.buildDeployButton(container, '放熱板', RADIATOR_UI.down, () => this.view?.toggleRadiator('down')),
    };
  }

  // 太陽電池パドル・放熱板1枚ぶんの展開/収納ボタンを組み立て、以後の更新に使う要素を返す。
  // ラベルは「部品名と左右・キーキャップ・状態」の並び。
  private buildDeployButton(
    container: HTMLElement, partName: string, side: { label: string; key: string }, onClick: () => void,
  ): DeployButtonDom {
    // 左右それぞれの部品状態を、操作可能なひとつの領域として表示する。
    const button = new Button('', onClick);
    button.element.classList.add('vessel-deploy-btn');
    const fill = document.createElement('div');
    fill.className = 'fill';
    const label = document.createElement('div');
    label.className = 'label';
    const name = `${partName}${side.label}`;
    const nameEl = document.createElement('span');
    nameEl.textContent = name;
    const state = document.createElement('span');
    label.append(nameEl, createKeyCap(side.key), state);
    button.element.replaceChildren(fill, label);
    container.appendChild(button.element);

    return { button, name, fill, state, lastText: '', lastFillWidth: '', lastFillColor: '' };
  }

  // 操作対象の状態を VESSEL パネルへ反映する。view が null(操作対象が無い)ならパネルごと隠す。
  public sync(view: VesselPanelViewModel | null, nowMs: number): void {
    this.view = view;
    if (!view) {
      this.chrome.setHidden(true);
      return;
    }
    this.chrome.setHidden(false);

    if (!this.throttle.due(nowMs)) return;

    // 建造の入口は、使えるドックがある間だけ出す。
    this.constructionRow.classList.toggle('hidden', view.startConstruction === null);
    this.coolingDumpButton.element.classList.toggle('hidden', view.coolingDumpRunning === null);
    if (view.coolingDumpRunning !== null) this.coolingDumpButton.setOn(view.coolingDumpRunning);
    this.syncDeployButtons(view);

    // 制動・微調整・進行方向ホールドは自分が掛けているモード(自分の色)。
    setStatePip(this.els.get('rcs'), view.rcsDamp, true);
    const throttleIdx = view.throttleIdx;
    this.syncMeter(
      this.throttleMeter,
      throttleIdx + 1,
      THROTTLE_LEVELS.length,
      { value: THROTTLE_LABELS[throttleIdx]!, unit: `${THROTTLE_LEVELS[throttleIdx]!.toFixed(1)} m/s²` },
      'normal',
    );
    this.throttleControl.setSelected(throttleIdx);

    // 動圧の行は、大気を受ける操作対象のときだけ出す。
    const qdyn = view.dynamicPressurePa;
    this.els.get('qdyn-row').classList.toggle('hidden', qdyn === null);
    let qdynLevel: AlarmLevel = 'normal';
    let qdynText = '';
    if (qdyn !== null) {
      qdynLevel = dynamicPressureAlarmLevel(qdyn, MAX_DYN_PRESSURE);
      const parts = qdyn >= 1000
        ? { value: (qdyn / 1000).toFixed(2), unit: 'kPa' }
        : { value: qdyn.toFixed(0), unit: 'Pa' };
      qdynText = `動圧 ${parts.value} ${parts.unit}`;
      this.syncMeter(this.qdynMeter, qdyn, MAX_DYN_PRESSURE, parts, qdynLevel);
    }

    // 微調整・進行方向ホールドの状態。
    setStatePip(this.els.get('fine'), view.fineAttitude, true);
    setStatePip(this.els.get('prohold'), view.progradeHold, true);

    // 主燃料は警報の閾値を持たないので、中立のまま残量だけを示す。
    const maxMainFuel = view.maxMainFuel;
    const clampedMainFuel = clamp(view.mainFuel, 0, maxMainFuel);
    this.syncMeter(
      this.mainFuelMeter,
      clampedMainFuel, maxMainFuel,
      { value: `${Math.round(clampedMainFuel)}`, unit: `/ ${Math.round(maxMainFuel)}` }, 'normal',
    );

    const maxRcsFuel = view.maxRcsFuel;
    const clampedRcsFuel = clamp(view.rcsFuel, 0, maxRcsFuel);
    const rcsFuelLevel = fuelAlarmLevel(clampedRcsFuel, maxRcsFuel);
    this.syncMeter(
      this.rcsFuelMeter,
      clampedRcsFuel, maxRcsFuel,
      { value: `${Math.round(clampedRcsFuel)}`, unit: `/ ${Math.round(maxRcsFuel)}` }, rcsFuelLevel,
    );

    // 畳んだ見出しには、最も重い状態を残す。平常なら主燃料の残量。
    const candidates = [
      {
        level: 'normal' as AlarmLevel,
        text: `主燃料 ${maxMainFuel > 0 ? fmtPercent(clampedMainFuel / maxMainFuel) : '0%'}`,
      },
      { level: rcsFuelLevel, text: `RCS燃料 ${maxRcsFuel > 0 ? fmtPercent(clampedRcsFuel / maxRcsFuel) : '0%'}` },
      { level: qdynLevel, text: qdynText },
    ];
    const worstLevel = worstAlarmLevel(rcsFuelLevel, qdynLevel);
    const summary = candidates.find((entry) => entry.level === worstLevel)!;
    this.els.setText('hud-vessel-status-summary', summary.text);
    applyAlarmLevel(this.els.get('hud-vessel-status-summary'), summary.level);
  }

  // now/max の実数からメーターの満ち幅・段・aria 属性を反映し、値の要素へ「値 単位」と段を書く。
  private syncMeter(
    dom: VesselMeterDom, now: number, max: number, parts: { value: string; unit: string }, level: AlarmLevel,
  ): void {
    dom.meter.setProgress(now, max, `${parts.value} ${parts.unit}`, level);
    applyAlarmLevel(dom.value, level);
    setReadout(dom.value, parts.value, parts.unit);
  }

  // 展開度・損耗度をボタンへ同期する。損耗の表示は wear が 0 より大きいときだけ出る。
  private syncDeployButton(dom: DeployButtonDom, state: DeployState): void {
    const { deploy, wear } = state;
    const deployed = deploy >= 0.5;
    const wearPct = Math.round(wear * 100);
    const highWear = wearPct > RADIATOR_HIGH_WEAR * 100;

    dom.button.setOn(deployed);

    // 損耗は残りの幅で示し、大きくなったときだけ色でも警告する。
    const fillWidth = `${100 - wearPct}%`;
    const fillColor = highWear ? 'var(--color-error)' : 'transparent';
    if (dom.lastFillWidth !== fillWidth) {
      dom.fill.style.width = fillWidth;
      dom.lastFillWidth = fillWidth;
    }
    if (dom.lastFillColor !== fillColor) {
      dom.fill.style.background = fillColor;
      dom.lastFillColor = fillColor;
    }

    const stateText = `${deployed ? '展開' : '収納'}${wear > 0 ? ` / 損耗${wearPct}%` : ''}`;
    if (dom.lastText !== stateText) {
      const text = `${dom.name} ${stateText}`;
      dom.state.textContent = stateText;
      dom.button.element.title = `${text}（クリックで${deployed ? '収納' : '展開'}）`;
      dom.button.element.setAttribute('aria-label', `${text}。クリックで${deployed ? '収納' : '展開'}`);
      dom.lastText = stateText;
    }
  }

  // 太陽電池パドルと放熱板の群を、装備の有無ごとに側単位で出し入れする。
  // 片側だけを積んだ船でも、積んでいる側のボタンは残る。
  private syncDeployButtons(view: VesselPanelViewModel): void {
    const { solar, radiator } = view;
    const visibility = deployGroupVisibility(
      solar !== null && solar.up !== null,
      solar !== null && solar.down !== null,
      radiator !== null && radiator.up !== null,
      radiator !== null && radiator.down !== null,
    );
    this.els.get('vessel-deploy-controls').classList.toggle('hidden', !visibility.showContainer);
    this.syncDeployGroup(this.solarButtons, solar, visibility.showSolarUp, visibility.showSolarDown);
    this.syncDeployGroup(this.radiatorButtons, radiator, visibility.showRadiatorUp, visibility.showRadiatorDown);
  }

  // 展開ボタン2つぶんの群を同期する。装備していない側のボタンは畳み、状態は書かない。
  private syncDeployGroup(
    buttons: Record<'up' | 'down', DeployButtonDom>,
    state: Record<'up' | 'down', DeployState | null> | null,
    showUp: boolean,
    showDown: boolean,
  ): void {
    buttons.up.button.element.classList.toggle('hidden', !showUp);
    buttons.down.button.element.classList.toggle('hidden', !showDown);
    if (state === null) return;
    if (state.up !== null) this.syncDeployButton(buttons.up, state.up);
    if (state.down !== null) this.syncDeployButton(buttons.down, state.down);
  }
}
