// ResizeObserver 購読口の回帰テスト。通知への応答がその場では走らず次のフレームへ
// 寄ることと、1フレーム内の複数の通知が1回の応答へまとまることを固定する。
// 応答が通知の中で同期に走ると、配置の書き換えが観測中の要素の大きさを同じ配信の中で
// 変え、ブラウザが undelivered notifications を報告する。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { observeResizes } from '../../src/hud-kit/resize-observer';

// ResizeObserver の代役。購読された要素を覚え、通知を手で発火できる。
class FakeResizeObserver {
  public static instances: FakeResizeObserver[] = [];
  public readonly observed: Element[] = [];

  public constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }

  public observe(target: Element): void {
    this.observed.push(target);
  }

  public unobserve(): void {}

  public disconnect(): void {}

  // 大きさの変化が届いたことにする。
  public fire(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

interface BrowserGlobals {
  ResizeObserver?: unknown;
  requestAnimationFrame?: unknown;
}

// ResizeObserver と requestAnimationFrame の代役を globalThis へ置く。restore で外す。
// frame を進めると、そのフレームへ積まれた応答がまとめて走る。
function stubBrowserGlobals(withObserver: boolean): {
  frame: () => void;
  restore: () => void;
} {
  const globals = globalThis as unknown as BrowserGlobals;
  const prevObserver = globals.ResizeObserver;
  const prevRaf = globals.requestAnimationFrame;
  let queue: FrameRequestCallback[] = [];
  FakeResizeObserver.instances = [];
  globals.ResizeObserver = withObserver ? FakeResizeObserver : undefined;
  globals.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    queue.push(callback);
    return queue.length;
  };
  return {
    frame: () => {
      const pending = queue;
      queue = [];
      for (const callback of pending) callback(0);
    },
    restore: () => {
      globals.ResizeObserver = prevObserver;
      globals.requestAnimationFrame = prevRaf;
    },
  };
}

// observe へ渡すだけの要素の代役。
function fakeElement(): HTMLElement {
  return {} as unknown as HTMLElement;
}

export function register(): void {
  test('resize-observer: 通知への応答は次のフレームまで走らない', () => {
    const stub = stubBrowserGlobals(true);
    try {
      let calls = 0;
      const observer = observeResizes([fakeElement()], () => {
        calls++;
      });
      assert.notEqual(observer, null);
      assert.equal(FakeResizeObserver.instances.length, 1);
      FakeResizeObserver.instances[0]!.fire();
      assert.equal(calls, 0);
      stub.frame();
      assert.equal(calls, 1);
    } finally {
      stub.restore();
    }
  });

  test('resize-observer: 1フレーム内の複数の通知は1回の応答へまとまる', () => {
    const stub = stubBrowserGlobals(true);
    try {
      let calls = 0;
      observeResizes([fakeElement(), fakeElement()], () => {
        calls++;
      });
      const fake = FakeResizeObserver.instances[0]!;
      assert.equal(fake.observed.length, 2);
      fake.fire();
      fake.fire();
      fake.fire();
      stub.frame();
      assert.equal(calls, 1);
      // フレームを跨いだ通知は、また次のフレームで応答する。
      fake.fire();
      assert.equal(calls, 1);
      stub.frame();
      assert.equal(calls, 2);
    } finally {
      stub.restore();
    }
  });

  test('resize-observer: ResizeObserver の無い環境では購読せず null を返す', () => {
    const stub = stubBrowserGlobals(false);
    try {
      let calls = 0;
      const observer = observeResizes([fakeElement()], () => {
        calls++;
      });
      assert.equal(observer, null);
      stub.frame();
      assert.equal(calls, 0);
    } finally {
      stub.restore();
    }
  });
}
