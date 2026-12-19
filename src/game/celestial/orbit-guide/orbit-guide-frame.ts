// 軌道ガイドが描く CR3BP 系について、副天体まわりの量を組むための ECI 値一式を解決する。
import { OrbitingMotion } from '../../../physics/celestial-motion';
import { secondaryFrameOf, type SecondaryFrame } from '../../../physics/lagrange';
import { guideSecondary } from '../../../physics/orbit-guide';
import type { CatalogSystemId } from '../../../physics/orbit-catalog';
import type { CelestialBodies } from '../celestial-bodies';

// 系の副天体まわりの CR3BP 量を組むための、時刻 t の ECI 値一式。副天体が星系に居ない・
// 公転していない・主天体が引けないなら null(その系のガイドは描かない)。
export function guideSecondaryFrameOf(
  celestialBodies: CelestialBodies, system: CatalogSystemId, t: number,
): SecondaryFrame | null {
  const motion = celestialBodies.findMotion(guideSecondary(system));
  return motion instanceof OrbitingMotion
    ? secondaryFrameOf(celestialBodies.celestialMotions, t, motion, t)
    : null;
}
