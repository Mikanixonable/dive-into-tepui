// WebAudio の基盤モジュール。AudioContext の生成・再開、共有合成素材（ホワイトノイズバッファ）、
// および基本ボイス（単発トーン・ノイズバースト）を一括管理する。
// 自動再生制限や非アクティブタブのミュート制御をカプセル化する。初回のユーザー入力まで ctx は null を維持する。
import { randSym } from '../math/random';
export class AudioEngine {
  private _ctx: AudioContext | null = null;
  private _noiseBuf: AudioBuffer | null = null;
  // ctx が開くのを待っている購読。開いた時点で呼び切って捨てる。
  private readonly pending: (() => void)[] = [];

  // 初回ユーザー入力をキャプチャフェーズで監視し、UIクリック時の即時発音に対応する。
  public constructor() {
    const open = (): void => {
      document.removeEventListener('pointerdown', open, true);
      document.removeEventListener('keydown', open, true);
      this.openContext();
    };
    document.addEventListener('pointerdown', open, true);
    document.addEventListener('keydown', open, true);
    document.addEventListener('visibilitychange', () => this.syncSuspension());
  }

  public get ctx(): AudioContext | null {
    return this._ctx;
  }

  public get noiseBuf(): AudioBuffer | null {
    return this._noiseBuf;
  }

  // ctx が開いたときに一度だけ呼ぶ購読。すでに開いていれば即座に呼ぶ。開くまで鳴らせない
  // 音源が、開いた時点で自分の宣言を鳴らし直すために使う。
  public whenUnlocked(listener: () => void): void {
    if (this._ctx) listener();
    else this.pending.push(listener);
  }

  // AudioContext と共有ホワイトノイズバッファを組む。ユーザー操作の中でしか呼ばない。
  private openContext(): void {
    try {
      this._ctx = new AudioContext();
    } catch {
      return;
    }
    const ctx = this._ctx;
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = randSym(1);
    this._noiseBuf = buf;
    this.syncSuspension();
    for (const listener of this.pending) listener();
    this.pending.length = 0;
  }

  // タブが見えているあいだだけ ctx を進める。止めているあいだは currentTime も進まないので、
  // 先読みで組み立てる音楽は、表示に戻ると止まった位置から続く。
  private syncSuspension(): void {
    const ctx = this._ctx;
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  }

  // 指定音高のトーンを、指数減衰で単発鳴らす。delay [s] で発音を遅らせられる。
  public tone(freq: number, duration: number, volume: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this._ctx;
    if (ctx) this.toneAt(freq, duration, volume, type, ctx.currentTime + delay);
  }

  // tone を ctx の時刻 startAt [s] に鳴らす。並べた音の間隔を ctx の時計どおりに保つときに使う。
  public toneAt(freq: number, duration: number, volume: number, type: OscillatorType, startAt: number): void {
    const ctx = this._ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, startAt);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + duration);
  }

  // 共有ノイズバッファをフィルタ・減衰させ、短いバースト音として鳴らす。
  public noiseBurst(duration: number, filterType: BiquadFilterType, freq: number, volume: number): void {
    const ctx = this._ctx;
    if (ctx) this.noiseBurstAt(duration, filterType, freq, volume, ctx.currentTime);
  }

  // noiseBurst を ctx の時刻 startAt [s] に鳴らす。
  public noiseBurstAt(
    duration: number, filterType: BiquadFilterType, freq: number, volume: number, startAt: number,
  ): void {
    const ctx = this._ctx;
    if (!ctx || !this._noiseBuf) return;
    // 再生速度と読み出し位置を毎回ずらし、同じノイズの繰り返しに聞こえないようにする。
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, startAt);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(startAt, Math.random() * 0.5, duration + 0.05);
  }
}
