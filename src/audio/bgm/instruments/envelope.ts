// 楽器共通の音量包絡。立ち上がりは線形、減衰は指数で、クリックノイズを避ける。

// 減衰の到達値。0 へは指数で近づけないので、聞こえない程度の小さな値で止める。
const DECAY_FLOOR = 0.001;
// 立ち上がりの開始値。ここも 0 にできないため。
const SILENCE = 0.0001;

// when から attackSec で peak へ立ち上がり、when + durationSec で減衰し切るゲインを作る。
// 接続先への配線は呼び手が行う。
export function envelopeGain(
  ctx: AudioContext, when: number, attackSec: number, peak: number, durationSec: number,
): GainNode {
  const env = ctx.createGain();
  env.gain.setValueAtTime(SILENCE, when);
  env.gain.linearRampToValueAtTime(peak, when + attackSec);
  env.gain.exponentialRampToValueAtTime(DECAY_FLOOR, when + durationSec);
  return env;
}
