// 発振器1つを立ち上がり~指数減衰の包絡で鳴らすだけの、いちばん素朴な楽器。
// 定位(pan)だけは曲の間ずっと要るので、パンナーはコンストラクタで組んで使い回す。
import { envelopeGain } from './envelope';
import type { ToneParams } from './types';
import type { Instrument } from '../instrument';

export class ToneInstrument implements Instrument {
  private readonly output: AudioNode;

  // destination は再生側のゲイン。定位はここで一度組んで曲の間ずっと使う。
  public constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    private readonly params: ToneParams,
  ) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = params.pan;
    panner.connect(destination);
    this.output = panner;
  }

  // when から鳴らす。時刻はすべて引数から導き、ctx.currentTime は読まない。
  public play(freq: number, when: number, durationSec: number, velocity: number): void {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = this.params.wave;
    osc.frequency.value = freq;
    const env = envelopeGain(ctx, when, this.params.attackSec, velocity * this.params.level, durationSec);
    osc.connect(env).connect(this.output);
    osc.start(when);
    osc.stop(when + durationSec + 0.05);
  }

  // 定位を音声グラフから外す。
  public dispose(): void {
    this.output.disconnect();
  }
}
