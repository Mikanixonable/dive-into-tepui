// 焼き込んだ表(RGBA の Float32Array)を半精度 DataTexture として GPU へ渡す持ち主。
// 直射表と天空光表は同じ引かれ方をする大気の表で、構築と所有・解放は共通。
import * as THREE from 'three/webgpu';

// 作ったテクスチャ全部(空きスロット用の 1×1 を含む)の所有者。
export class BakedTableTextures {
  private readonly textures = new Set<THREE.DataTexture>();

  // 焼いた中身を半精度テクスチャへ写し、所有へ登録して返す。
  public create(data: Float32Array, width: number, height: number): THREE.DataTexture {
    // 半精度テクスチャの中身は 16bit の列で渡す — Float32Array のまま置くと
    // 32bit の値が半精度 2 個として読み直されて値が壊れる。
    const texels = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i++) texels[i] = THREE.DataUtils.toHalfFloat(data[i]!);
    const texture = new THREE.DataTexture(
      texels, width, height, THREE.RGBAFormat, THREE.HalfFloatType,
      THREE.UVMapping, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping,
      THREE.LinearFilter, THREE.LinearFilter, 1,
    );
    texture.needsUpdate = true;
    this.textures.add(texture);
    return texture;
  }

  // 作ったテクスチャをすべて解放する。
  public dispose(): void {
    for (const texture of this.textures) texture.dispose();
    this.textures.clear();
  }
}
