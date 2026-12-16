// マーカーの種別ごとの見た目 — 重なり順・識別色・字送り・字の大きさ。骨格(枠・シンボル・
// ラベルの置き方)はマーカー装置が持ち、ここはその上に種別の意味を重ねる。
import { injectOnce } from '../../hud-kit/inject-style';
import { LIGHT_PALETTE } from '../../theme';
import { COLOR_MARKER_ALLY, COLOR_MARKER_NODE, COLOR_MARKER_FUEL, COLOR_MARKER_MATERIAL, COLOR_BASE } from './marker-identity';

const COLOR_MARKER_TGTDIR = '#ff7ab0';
const COLOR_MARKER_BOARDPASS = '#ffffff';
const COLOR_MARKER_SELF = '#dfe3e8';
const COLOR_MARKER_PLANNED = '#8fd0ff';

// マーカー要素はどれも #hud の下に出る。装置が書く骨格を打ち消す枝は、無印クラスでは
// 詳細度が並んで注入順に左右されるため、#hud を冠して確実に勝たせる。
const MARKER_IDENTITY_STYLE = `
/* 種別ごとの重なり順と、種別ごとに変える記号の大きさ。 */
.mk {
  --z-mk-base: 0;
  --z-mk-node: 1;
  --z-mk-ammo: 2;
  --z-mk-enemy: 3;
  --z-mk-self: 4;
  --z-mk-longpress: 5;

  --mk-scale-vessel: 0.6667;
  --mk-scale-element: 0.5;
  --mk-scale-poi: 0.8;
  --mk-scale-lagrange: 1.5;
}

#hud .mk { z-index: var(--z-mk-base); }
#hud .mk-node, #hud .mk-mnode, #hud .mk-burn, #hud .mk-poi, #hud .mk-base, #hud .mk-nav, #hud .mk-dir, #hud .mk-bearing-triangle, #hud .mk-boardpass, #hud .mk-lead, #hud .mk-pro, #hud .mk-retro, #hud .mk-nrm, #hud .mk-rad, #hud .mk-tgtdir, #hud .mk-boresight, #hud .mk-construction-node { z-index: var(--z-mk-node); }
#hud .mk-ammo { z-index: var(--z-mk-ammo); }
#hud .mk-fuel { z-index: var(--z-mk-ammo); }
#hud .mk-material { z-index: var(--z-mk-ammo); }
#hud .mk-enemy, #hud .mk-target, #hud .mk-ally { z-index: var(--z-mk-enemy); }
#hud .mk-self { z-index: var(--z-mk-self); }
#hud .mk-longpress { z-index: var(--z-mk-longpress); }

/* ラベルの詰め幅。種別ごとに変える枝(.mk-poi)が同じ冠で上書きする。 */
#hud .mk .lbl { margin-top: var(--space-1); }

/* インライン SVG 寸法（目盛ドット等）を優先保持するクラス */
.mk-raw-svg .sym svg, .mk-plantick .sym svg { display: block; width: auto !important; height: auto !important; }

/* 各種エンティティ・要素別スタイル */
.mk-enemy .lbl, .mk-target .lbl, .mk-ally .lbl, .mk-self .lbl { font-size: var(--font-xxs); line-height: 1.2; white-space: pre; }
.mk-dir { color: var(--text-strong); font-size: var(--font-s); text-shadow: none; }
#hud .mk-bearing-triangle .sym { font-size: var(--glyph-2-3); }
#hud .mk-ally-dir .sym { font-size: var(--glyph-1-3); }

.mk-boresight { color: var(--text-strong); font-size: var(--glyph-boresight); }
.mk-boresight .sym { width: 48px; height: 48px; }
.mk-boresight .lbl {
  top: auto; left: 100%; bottom: 100%; margin: 0 0 var(--space-1) var(--space-3);
  white-space: pre; text-align: left; font-size: var(--font-xxs); line-height: 1.2;
}
/* 散布界の状態 — 逆光で開く(GLARE)は警告色、順光で締まる(SUN)は良い状態の色。 */
.mk-boresight--glare { color: var(--color-warning); }
.mk-boresight--sun { color: var(--color-success); }

.mk-target { color: var(--color-signal); }
.mk-enemy { color: var(--text-strong); }
/* 命中した敵マーカーの閃き。記号を一瞬明るく光らせ、命中を遠距離からでも読ませる。 */
#hud .mk-hit .sym { filter: brightness(2.2) drop-shadow(0 0 5px currentColor); }
.mk-ally { color: ${COLOR_MARKER_ALLY}; }
.mk-lead { color: var(--color-primary); }
.mk-pro { color: var(--axis-prograde); }
.mk-retro { color: var(--axis-prograde); }
.mk-nrm { color: var(--axis-normal); }
.mk-rad { color: var(--axis-radial); }
.mk-tgtdir { color: ${COLOR_MARKER_TGTDIR}; }
.mk-node { color: ${COLOR_MARKER_NODE}; }
.mk-boardpass { color: ${COLOR_MARKER_BOARDPASS}; }
.mk-boardpass .sym { font-size: var(--font-xxs); }
.mk-mnode { color: var(--color-primary-hover); }
.mk-mnode .lbl { white-space: pre; line-height: 1.25; }
#hud .mk-mnode .lbl, #hud .mk-burn .lbl { margin-top: var(--space-2); }
.mk-burn { color: var(--color-primary); }
.mk-self { color: ${COLOR_MARKER_SELF}; }
.mk-ammo { color: var(--text-dim); }
.mk-fuel { color: ${COLOR_MARKER_FUEL}; }
.mk-material { color: ${COLOR_MARKER_MATERIAL}; }
.mk-planned { color: ${COLOR_MARKER_PLANNED}; }
.mk-apsis { color: ${COLOR_MARKER_PLANNED}; }
.mk-impact { color: var(--color-error); }
.mk-plantick { color: var(--text-dim); }

/* 建造の接続ノード。置ける=成功色、置けない=エラー色。指しているノードはひと回り大きい。
   有効・不適合を色で読ませる必要があるので、模式図の一括黒化へは入れない。 */
.mk-construction-node { color: var(--color-success); }
.mk-construction-node-invalid { color: var(--color-error); }
.mk-construction-node .sym { font-size: calc(var(--glyph-base) * var(--mk-scale-element)); }
.mk-construction-node-pointed .sym { font-size: calc(var(--glyph-base) * var(--mk-scale-element) * 1.5); }
.mk-construction-node .lbl { color: var(--color-error); font-size: var(--font-xxs); line-height: 1.2; white-space: pre; }

.mk-poi { color: var(--text-strong); }
.mk-poi:not(.mk-lagrange) .sym { font-size: calc(var(--glyph-poi) * var(--mk-scale-poi)); }
.mk-poi.mk-lagrange .sym { font-size: calc(var(--glyph-poi) * var(--mk-scale-lagrange)); }
.mk-poi .lbl { font-size: var(--font-s); border-radius: var(--radius-s); background: var(--surface-weak); white-space: pre; line-height: 1.25; text-align: center; display: inline-flex; flex-direction: column; align-items: flex-start; }
.mk-poi:not(.mk-lagrange) .lbl { font-size: calc(var(--font-s) * 0.85); }
.mk-poi:not(.mk-lagrange) .lbl .lbl-main { align-self: center; font-size: var(--font-s); font-weight: 500; color: var(--text-strong); }
.mk-poi:not(.mk-lagrange) .lbl .lbl-sub { font-size: calc(var(--font-s) * 0.78); color: var(--text-dim); opacity: 0.85; line-height: 1.2; white-space: nowrap; text-align: left; font-weight: normal; }
.mk-poi.mk-lagrange .lbl { font-size: calc(var(--font-s) * 0.7); white-space: pre; line-height: 1.25; text-align: center; }
.mk-poi.mk-lagrange .lbl::first-line { font-size: var(--font-s); }
#hud .mk-poi .lbl { margin-top: var(--space-2); padding: var(--space-1) var(--space-2); }

.mk-base { color: ${COLOR_BASE}; text-shadow: 0 0 4px var(--bg); }
.mk-geolabel { color: var(--text-dim); font-size: var(--font-xxs); pointer-events: none; }
.mk-geolabel .sym { font-size: var(--font-xxs); letter-spacing: 1.2px; white-space: nowrap; text-shadow: 0 0 3px var(--bg); }

/* スケール用 CSS トークンによる標準化設定 */
.mk-apsis .sym, .mk-node .sym, .mk-mnode .sym, .mk-burn .sym, .mk-planned .sym { font-size: calc(var(--glyph-base) * var(--mk-scale-element)); }
.mk-apsis .sym svg, .mk-node .sym svg, .mk-mnode .sym svg, .mk-burn .sym svg, .mk-planned .sym svg {
  width: calc(100% * var(--mk-scale-element)); height: calc(100% * var(--mk-scale-element));
}

.mk-self .sym, .mk-enemy .sym, .mk-target .sym, .mk-ally .sym { font-size: calc(var(--glyph-base) * var(--mk-scale-vessel)); }
.mk-self .sym svg, .mk-enemy .sym svg, .mk-target .sym svg, .mk-ally .sym svg {
  width: calc(100% * var(--mk-scale-vessel)); height: calc(100% * var(--mk-scale-vessel));
}

.mk-longpress { width: 40px; height: 40px; }
.mk-longpress .sym { border: 2px solid var(--color-primary); border-radius: 50%; box-sizing: border-box; }

/* 模式図では 3D 世界が白背景になるため、暗い背景前提の var(--bg) 基準の影はどのマーカーでも
   縁取りが浮く。マーカー種を問わず一括で打ち消す(.mk 自身ではなく実際に文字を描く .sym/.lbl
   へ直接指定し、.mk-base のような個別の text-shadow 指定より必ず勝つようにする)。 */
[data-render-style="schematic"] .mk .sym,
[data-render-style="schematic"] .mk .lbl { text-shadow: none; }

/* 暗い背景向けの色のまま白背景に置かれるマーカーは、選択中テーマに関わらず theme.ts の
   light パレットの文字色へ差し替える。写実スタイルでは各々の識別色(計画・拠点・衝突予測
   など)のままだが、模式図では他の輪郭線・グリッドと同じく黒一色で統一する。 */
[data-render-style="schematic"] .mk-self,
[data-render-style="schematic"] .mk-enemy,
[data-render-style="schematic"] .mk-ally,
[data-render-style="schematic"] .mk-boardpass,
[data-render-style="schematic"] .mk-dir,
[data-render-style="schematic"] .mk-boresight,
[data-render-style="schematic"] .mk-poi,
[data-render-style="schematic"] .mk-geolabel,
[data-render-style="schematic"] .mk-plantick,
[data-render-style="schematic"] .mk-planned,
[data-render-style="schematic"] .mk-apsis,
[data-render-style="schematic"] .mk-impact,
[data-render-style="schematic"] .mk-mnode,
[data-render-style="schematic"] .mk-burn,
[data-render-style="schematic"] .mk-base { color: ${LIGHT_PALETTE.title}; }

/* ラベルの引き出し線。色をここへ置くことで、模式図の白背景でも読める値へ差し替えられる。 */
.mk-lead { stroke: var(--fill-4); }
[data-render-style="schematic"] .mk-lead { stroke: ${LIGHT_PALETTE.muted}; }

/* 天体ラベルの札。模式図では白背景の上に文字だけで読ませるため、地を落とす。
   .lbl-main/.lbl-sub は上の一括ルールより詳細度が高い個別の色を持つため、ここで
   改めて上書きする。 */
[data-render-style="schematic"] .mk-poi .lbl { background: none; }
[data-render-style="schematic"] .mk-poi:not(.mk-lagrange) .lbl .lbl-main,
[data-render-style="schematic"] .mk-poi:not(.mk-lagrange) .lbl .lbl-sub { color: ${LIGHT_PALETTE.title}; }
`;

// 種別ごとの見た目を document へ注入する。二度目以降の呼び出しは何もしない。
export function injectMarkerIdentityStyle(): void {
  injectOnce('marker-identity-style', MARKER_IDENTITY_STYLE);
}
