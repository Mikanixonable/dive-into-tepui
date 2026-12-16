// DOM 行の長押しの回帰テスト。検出器の判定時間・フィードバック通知と、
// ヘルパーの発火・キャンセル条件・click 抑止・contextmenu との等価性を固定する。
import * as assert from 'node:assert/strict';
import { test } from '../harness';
import { LongPressDetector } from '../../src/input-devices/long-press-detector';
import { DomLongPress, type LongPressTarget } from '../../src/hud-kit/widgets/long-press';
import { helpRows } from '../../src/game/hud/windows/help-content';

// 検出器の判定時間(長押し 500ms・フィードバック 300ms)の実時間で待つため、
// 待ち時間は判定時間より余裕を持たせる。
const FIRE_WAIT_MS = 650;
const FEEDBACK_WAIT_MS = 450;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// DOM の無い node テストで使う最小の要素代役。リスナーの登録・発火と classList だけを持つ。
class FakeLongPressTarget implements LongPressTarget {
  public isConnected = true;
  private readonly listeners = new Map<string, EventListener[]>();
  private readonly classes = new Set<string>();
  public readonly classList = {
    add: (token: string): void => {
      this.classes.add(token);
    },
    remove: (token: string): void => {
      this.classes.delete(token);
    },
    toggle: (token: string, force?: boolean): boolean => {
      const on = force ?? !this.classes.has(token);
      if (on) this.classes.add(token);
      else this.classes.delete(token);
      return on;
    },
  };

  public addEventListener(type: string, listener: EventListener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  public removeEventListener(type: string, listener: EventListener): void {
    const list = this.listeners.get(type) ?? [];
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  public setPointerCapture(_pointerId: number): void {}

  // 登録したリスナーを登録順に呼ぶ。同じ要素上では capture の指定は順序に
  // 影響しないため、ここでは区別しない。
  public emit(type: string, event: Event): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }

  public hasClass(token: string): boolean {
    return this.classes.has(token);
  }
}

// 送るイベントと、preventDefault/stopPropagation が呼ばれたかの記録。
interface FakeEventRecord {
  readonly event: Event;
  prevented(): boolean;
  stopped(): boolean;
}

function fakeEvent(init: {
  pointerId?: number;
  pointerType?: string;
  clientX?: number;
  clientY?: number;
}): FakeEventRecord {
  let prevented = false;
  let stopped = false;
  const event = {
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'touch',
    clientX: init.clientX ?? 100,
    clientY: init.clientY ?? 200,
    preventDefault(): void {
      prevented = true;
    },
    stopPropagation(): void {
      stopped = true;
    },
  } as unknown as Event;
  return {
    event,
    prevented: (): boolean => prevented,
    stopped: (): boolean => stopped,
  };
}

export function register(): void {
  test('dom long press: タッチの長押しで contextmenu と同じ座標のコールバックが1回だけ呼ばれる', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const _longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({ pointerId: 7, clientX: 120, clientY: 220 }).event);
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls, [[120, 220]]);
  });

  test('dom long press: 離すのが早ければ発火しない', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const _longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({}).event);
    await sleep(100);
    el.emit('pointerup', fakeEvent({}).event);
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls, []);
  });

  test('dom long press: 閾値を超えて動けば発火しない', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const _longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({ clientX: 100, clientY: 200 }).event);
    el.emit('pointermove', fakeEvent({ clientX: 120, clientY: 200 }).event);
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls, []);
  });

  test('dom long press: 閾値未満の動きでは発火する', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const _longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({ clientX: 100, clientY: 200 }).event);
    el.emit('pointermove', fakeEvent({ clientX: 103, clientY: 200 }).event);
    await sleep(FIRE_WAIT_MS);
    assert.equal(calls.length, 1);
  });

  test('dom long press: マウスの押下では発火しない', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const _longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({ pointerType: 'mouse' }).event);
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls, []);
  });

  test('dom long press: 判定中は pressed が付き、発火で外れる', async () => {
    const el = new FakeLongPressTarget();
    const _longPress = new DomLongPress(el, () => {});
    el.emit('pointerdown', fakeEvent({}).event);
    assert.equal(el.hasClass('pressed'), false);
    await sleep(FEEDBACK_WAIT_MS);
    assert.equal(el.hasClass('pressed'), true);
    await sleep(FIRE_WAIT_MS - FEEDBACK_WAIT_MS);
    assert.equal(el.hasClass('pressed'), false);
  });

  test('dom long press: 発火後の click は止め、次のタップの click は止めない', async () => {
    const el = new FakeLongPressTarget();
    const _longPress = new DomLongPress(el, () => {});
    el.emit('pointerdown', fakeEvent({}).event);
    await sleep(FIRE_WAIT_MS);
    el.emit('pointerup', fakeEvent({}).event);
    const click = fakeEvent({});
    el.emit('click', click.event);
    assert.equal(click.prevented(), true);
    assert.equal(click.stopped(), true);
    // 次のタップでは抑止が残らない。
    el.emit('pointerdown', fakeEvent({}).event);
    el.emit('pointerup', fakeEvent({}).event);
    const nextClick = fakeEvent({});
    el.emit('click', nextClick.event);
    assert.equal(nextClick.prevented(), false);
    assert.equal(nextClick.stopped(), false);
  });

  test('dom long press: hasFired と cancel で contextmenu との二重開きを防げる', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({}).event);
    await sleep(FIRE_WAIT_MS);
    assert.equal(longPress.hasFired(), true);
    assert.equal(calls.length, 1);
    // contextmenu が判定より先に届いた体で cancel すれば、発火は止まる。
    const el2 = new FakeLongPressTarget();
    const calls2: [number, number][] = [];
    const longPress2 = new DomLongPress(el2, (x, y) => {
      calls2.push([x, y]);
    });
    el2.emit('pointerdown', fakeEvent({}).event);
    longPress2.cancel();
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls2, []);
    assert.equal(longPress2.hasFired(), false);
  });

  test('dom long press: DOM から外れた行の長押しは開かない', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const _longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({}).event);
    el.isConnected = false;
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls, []);
  });

  test('dom long press: dispose すれば発火しない', async () => {
    const el = new FakeLongPressTarget();
    const calls: [number, number][] = [];
    const longPress = new DomLongPress(el, (x, y) => {
      calls.push([x, y]);
    });
    el.emit('pointerdown', fakeEvent({}).event);
    longPress.dispose();
    await sleep(FIRE_WAIT_MS);
    assert.deepEqual(calls, []);
    assert.equal(el.hasClass('pressed'), false);
  });

  test('long press detector: フィードバック通知は判定中に位置を、終われば null を渡す', async () => {
    const feedback: ({ readonly x: number; readonly y: number } | null)[] = [];
    const detector = new LongPressDetector(() => {}, (point) => {
      feedback.push(point);
    });
    detector.start(1, { x: 10, y: 20 });
    await sleep(FEEDBACK_WAIT_MS);
    assert.deepEqual(feedback, [{ x: 10, y: 20 }]);
    detector.cancel();
    assert.deepEqual(feedback, [{ x: 10, y: 20 }, null]);
  });

  test('long press detector: 発火すると hasFired が真になり、cancel で戻る', async () => {
    let fired = 0;
    const detector = new LongPressDetector(() => {
      fired += 1;
    });
    detector.start(3, { x: 0, y: 0 });
    await sleep(FIRE_WAIT_MS);
    assert.equal(fired, 1);
    assert.equal(detector.hasFired(3), true);
    detector.cancel(3);
    assert.equal(detector.hasFired(3), false);
  });

  test('dom long press: ヘルプのプロパティ行は一覧の行の長押しを案内する', () => {
    for (const coarse of [false, true]) {
      const rows = helpRows(coarse);
      const found = rows.find((r) => r.label === 'プロパティ・メニュー');
      assert.ok(found, 'プロパティ・メニューの行がある');
      assert.match(found.description, /一覧の行も同じ操作でプロパティウィンドウを開く/);
    }
  });
}
