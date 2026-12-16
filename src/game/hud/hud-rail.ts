// HUD のレール要素。根から左右どちらかのレールを探し、無ければ根を返す。
export function hudRail(root: HTMLElement, side: 'left' | 'right'): HTMLElement {
  return root.querySelector<HTMLElement>(`.hud-rail-${side}`) ?? root;
}
