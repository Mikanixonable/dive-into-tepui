// 表示パネルを持ち、その操作を選択の書き換えとして返して、書き戻された値をパネルの表示状態へ当てる。
// 天体分類・天球グリッドとタブの選択はセーブを跨いで共通の設定として、軌道ガイドはこのセーブの選択
// (視点)として扱う。
import { catalogFamilyIndex } from '../../celestial/orbit-guide/orbit-guide-catalog';
import { normalizeOrbitGuideSettings } from '../../viewer/orbit-guide-settings';
import { ViewOptionsPanel } from './view-options-panel';
import type { OrbitGuideCommands } from '../../viewer/orbit-guide-commands';
import type { OrbitGuideSource } from '../../viewer/orbit-guide-selection';
import type { ViewOptionsSettings } from '../../view/view-options-settings';
import type { PanelCollapse } from '../panel-chrome';

export class ViewOptionsControl {
  private readonly panel: ViewOptionsPanel;

  // root はパネルを差し込む先、collapse は折りたたみトグルの配線役。settings の現在値と、このセーブの
  // 軌道ガイド orbitGuide の現在値をパネルへ当て、パネルの操作は settings の書き換えと
  // orbitGuideCommands の命令として返す。
  public constructor(
    root: HTMLElement, collapse: PanelCollapse, settings: ViewOptionsSettings,
    orbitGuide: OrbitGuideSource, orbitGuideCommands: OrbitGuideCommands,
  ) {
    const panel = new ViewOptionsPanel(root, collapse, catalogFamilyIndex(), {
      // 対象クラスのラベル・軌道線。互いに独立したトグルとして書き戻す。
      onMapDisplayToggle: (key, on) => {
        const next = { ...settings.mapDisplay.current, [key]: on };
        settings.onMapDisplayChange(next);
        panel.setMapDisplayToggles(next);
      },
      onRenderStyleChange: (style) => {
        settings.onRenderStyleChange(style);
        panel.setRenderStyle(style);
      },
      // 天球グリッド。行見出しと面・極・網は、互いに独立したトグルとして書き戻す。
      onGridToggle: (key, on) => {
        const next = { ...settings.grid.current, [key]: on };
        settings.onGridChange(next);
        panel.setGridVisibility(next);
      },
      // 軌道ガイド(ゼロ速度曲線を含む)。編集結果は範囲・本数を丸めてから書き戻す。
      onOrbitGuideChange: (edited) => {
        const next = normalizeOrbitGuideSettings(edited);
        orbitGuideCommands.setSettings(next);
        panel.setOrbitGuideSettings(next);
      },
      // タブの選択。セーブを跨いで共通なので、これも設定として書き戻す。
      onTabChange: (tab) => {
        settings.onTabChange(tab);
        panel.setSelectedTab(tab);
      },
      onOrbitGuideGroupTabChange: (tab) => {
        settings.onOrbitGuideGroupTabChange(tab);
        panel.setOrbitGuideGroupTab(tab);
      },
    });
    this.panel = panel;
    panel.setMapDisplayToggles(settings.mapDisplay.current);
    panel.setRenderStyle(settings.renderStyle.current);
    panel.setGridVisibility(settings.grid.current);
    panel.setOrbitGuideSettings(orbitGuide.settings);
    panel.setSelectedTab(settings.tab.current);
    panel.setOrbitGuideGroupTab(settings.orbitGuideGroupTab.current);
  }

  // パネルを出すかどうかを切り替える。
  public setVisible(visible: boolean): void {
    this.panel.setVisible(visible);
  }

  // 描いている軌道ガイド線の総数を、本数の警告のためパネルへ渡す。
  public setOrbitGuideLineCount(total: number): void {
    this.panel.setOrbitGuideLineCount(total);
  }

  // パネルを取り除く。
  public dispose(): void {
    this.panel.dispose();
  }
}
