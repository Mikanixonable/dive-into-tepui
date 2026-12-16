// 建造ドックの使用可否: 健全な建造ドックの判定と、船体が持つ使用可能ドックの列挙。
import type { PresentationShip, PresentationShipModule } from '../presentation-ports';

// 使用可能な建造ドックか。健全な(hp > 0 の)建造ドックだけが使え、接続中かどうかは問わない。
export function isUsableConstructionDock(module: PresentationShipModule): boolean {
  return module.kind === 'dock' && module.hp > 0;
}

// ship が持つ使用可能な建造ドックの一覧。
export function usableConstructionDocks(ship: PresentationShip): readonly PresentationShipModule[] {
  return ship.assembly.modules.filter(isUsableConstructionDock);
}

// ship が建造を始められる状態か。健全なコックピットで操縦でき、使用可能な建造ドックを持つこと。
export function hasUsableConstructionDock(ship: PresentationShip): boolean {
  return ship.capabilities.controllable && usableConstructionDocks(ship).length > 0;
}
