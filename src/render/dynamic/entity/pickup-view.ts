// 軌道上の補給物(弾薬・RCS燃料・素材)の見た目。種別ごとに焼いたモデルだけが違う。
// 素材の焼いたモデルはまだ無いので、弾薬の箱を借りる。
import type * as THREE from 'three/webgpu';
import { cloneIndependent, memoParseIndependent } from '../model-template';
import { DynamicView } from '../dynamic-view';
import { getAmmoPickupTemplate } from '../ammo-models';
import rcsFuelPickupData from '../../../assets/models/rcsFuel.json';

const PARSE = {
  ammo: (): THREE.Group => cloneIndependent(getAmmoPickupTemplate()),
  'rcs-fuel': memoParseIndependent<THREE.Group>(rcsFuelPickupData),
  material: (): THREE.Group => cloneIndependent(getAmmoPickupTemplate()),
} as const;

export class PickupView extends DynamicView {
  // kind に対応する焼いたモデルを複製して scene へ登録する。
  public constructor(scene: THREE.Scene, kind: keyof typeof PARSE) {
    super(PARSE[kind](), scene);
  }
}
