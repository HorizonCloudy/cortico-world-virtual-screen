/**
 * engine-send 离线单测：用假 os 覆盖 foreground send-* 的
 *  - 前台窗口安全校验时序（R-02：首次拒绝；让位后第二次校验拒绝；type 分段前再次拒绝）
 *  - 按键抬起兜底（R-03：buttonDown 后即使 moveTo 抛错也调用 buttonUp）
 * 不加载 koffi、不碰真实键鼠。
 */
import { describe, it, expect } from 'vitest';
import { newOwnState, sendClick, sendDrag, sendKey, sendType, type SendOs } from '../src/engine-send.ts';
import type { Button } from '../src/ipc.ts';
import type { KeyChord } from '../src/keys.ts';

type GuardResult = { ok: true } | { ok: false; reason: string };

class FakeOs implements SendOs {
  guardResults: GuardResult[];
  guardCalls = 0;
  calls: string[] = [];
  down: Button[] = [];
  up: Button[] = [];
  typed: string[] = [];
  chords: KeyChord[] = [];
  moveToCalls = 0;
  throwOnMoveToAt = -1;

  constructor(opts: { guard?: GuardResult[]; throwOnMoveToAt?: number } = {}) {
    this.guardResults = [...(opts.guard ?? [])];
    if (opts.throwOnMoveToAt !== undefined) this.throwOnMoveToAt = opts.throwOnMoveToAt;
  }

  tick(): number {
    return 1_000_000;
  }
  cursor(): { x: number; y: number } {
    return { x: 0, y: 0 };
  }
  lastInputTick(): number {
    return 0;
  }
  moveTo(x: number, y: number): void {
    this.moveToCalls++;
    this.calls.push(`moveTo:${x},${y}`);
    if (this.moveToCalls === this.throwOnMoveToAt) throw new Error('SendInput 只送出 0/1 个事件');
  }
  buttonDown(b: Button): void {
    this.down.push(b);
    this.calls.push(`down:${b}`);
  }
  buttonUp(b: Button): void {
    this.up.push(b);
    this.calls.push(`up:${b}`);
  }
  wheel(): void {}
  typeUnicode(t: string): void {
    this.typed.push(t);
    this.calls.push(`type:${t}`);
  }
  chord(strokes: KeyChord): void {
    this.chords.push(strokes);
    this.calls.push('chord');
  }
  foregroundGuard(_expectDisplayId: string, _expectHandle?: string): GuardResult {
    this.guardCalls++;
    this.calls.push(`guard:${this.guardCalls}`);
    return this.guardResults.shift() ?? { ok: true };
  }
}

const YIELD = { userIdleMs: 0, maxWaitMs: 0 };
const noSleep = async (): Promise<void> => {};
const DEPS = { sleep: noSleep, now: () => 0 };

const CHORD: KeyChord = [{ vk: 0x41, extended: false }];

describe('sendKey / sendType 的前台窗口安全校验时序 (R-02)', () => {
  it('sendKey:第一次 guard 拒绝时立即返回 ok:false,不等待不注入', async () => {
    const os = new FakeOs({ guard: [{ ok: false, reason: '首次拒绝：前台在主屏' }] });
    const res = await sendKey(
      os,
      { op: 'send-key', chords: [CHORD], yield: YIELD, expectDisplayId: '\\\\.\\DISPLAY2', expectHandle: '0x20' },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, waitedMs: 0, ok: false, reason: '首次拒绝：前台在主屏' });
    expect(os.guardCalls).toBe(1);
    expect(os.chords).toEqual([]);
  });

  it('sendKey:第一次通过、让位后第二次拒绝 → ok:false 且不调用 chord', async () => {
    const os = new FakeOs({
      guard: [{ ok: true }, { ok: false, reason: '让位期间用户切到主屏窗口' }],
    });
    const res = await sendKey(
      os,
      { op: 'send-key', chords: [CHORD], yield: YIELD, expectDisplayId: '\\\\.\\DISPLAY2', expectHandle: '0x20' },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, ok: false, reason: '让位期间用户切到主屏窗口' });
    expect(os.guardCalls).toBe(2);
    expect(os.chords).toEqual([]);
  });

  it('sendType:第一次通过、让位后第二次拒绝 → ok:false 且不调用 typeUnicode', async () => {
    const os = new FakeOs({
      guard: [{ ok: true }, { ok: false, reason: '让位期间用户切到主屏窗口' }],
    });
    const res = await sendType(
      os,
      {
        op: 'send-type',
        text: 'hello world',
        chunkDelayMs: 0,
        yield: YIELD,
        expectDisplayId: '\\\\.\\DISPLAY2',
        expectHandle: '0x20',
      },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, ok: false, reason: '让位期间用户切到主屏窗口' });
    expect(os.guardCalls).toBe(2);
    expect(os.typed).toEqual([]);
  });

  it('sendType:每 16 字符分段前再查 guard,第二次分段被拒 → 立即停止并回报已输入字符数', async () => {
    const text = 'abcdefghijklmnop' + 'QRSTUVWXYZ012345'; // 32 字符 = 2 段
    const os = new FakeOs({
      guard: [{ ok: true }, { ok: true }, { ok: false, reason: '分段前发现前台已切走' }],
    });
    const res = await sendType(
      os,
      { op: 'send-type', text, chunkDelayMs: 0, yield: YIELD, expectDisplayId: '\\\\.\\DISPLAY2' },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, ok: false, reason: '分段前发现前台已切走', typed: 16 });
    expect(os.guardCalls).toBe(3);
    expect(os.typed).toEqual(['abcdefghijklmnop']);
  });

  it('sendType:guard 始终通过时分段发完并回报 typed=总字符数', async () => {
    const text = 'abcdefghijklmnop' + 'QRSTUVWXYZ012345';
    const os = new FakeOs();
    const res = await sendType(
      os,
      { op: 'send-type', text, chunkDelayMs: 0, yield: YIELD, expectDisplayId: '\\\\.\\DISPLAY2' },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, ok: true, typed: 32 });
    expect(os.typed).toEqual(['abcdefghijklmnop', 'QRSTUVWXYZ012345']);
    expect(os.guardCalls).toBe(3); // 首次 + 让位后 + 第 2 段前
  });
});

describe('buttonDown 后保证抬起 (R-03)', () => {
  it('sendDrag:移动中 SendInput 抛错时仍调用 buttonUp,错误继续抛出', async () => {
    // moveTo 调用顺序：起点(1) → 步 1(2) → 步 2(3, 抛错)
    const os = new FakeOs({ throwOnMoveToAt: 3 });
    await expect(
      sendDrag(
        os,
        { op: 'send-drag', fromX: 0, fromY: 0, toX: 100, toY: 0, yield: YIELD },
        newOwnState(),
        DEPS,
      ),
    ).rejects.toThrow('SendInput 只送出 0/1 个事件');
    expect(os.down).toEqual(['left']);
    expect(os.up).toEqual(['left']);
    expect(os.calls[os.calls.length - 1]).toBe('up:left');
  });

  it('sendDrag:正常路径按下/抬起各一次且顺序正确', async () => {
    const os = new FakeOs();
    const res = await sendDrag(
      os,
      { op: 'send-drag', fromX: 0, fromY: 0, toX: 100, toY: 0, yield: YIELD },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, ok: true });
    expect(os.down).toEqual(['left']);
    expect(os.up).toEqual(['left']);
    expect(os.calls.indexOf('down:left')).toBeLessThan(os.calls.indexOf('up:left'));
  });

  it('sendClick:每次 buttonDown 后都配对 buttonUp(双击=2 对)', async () => {
    const os = new FakeOs();
    const res = await sendClick(
      os,
      { op: 'send-click', screenX: 10, screenY: 20, button: 'right', clicks: 2, yield: YIELD },
      newOwnState(),
      DEPS,
    );
    expect(res).toMatchObject({ yielded: false, ok: true });
    expect(os.down).toEqual(['right', 'right']);
    expect(os.up).toEqual(['right', 'right']);
    expect(os.calls).toEqual([
      'moveTo:10,20',
      'down:right',
      'up:right',
      'down:right',
      'up:right',
    ]);
  });

  it('sendClick:buttonDown 抛错时不残留按下（无 down 则无 up 需求），错误向上抛出', async () => {
    const os = new FakeOs();
    os.buttonDown = () => {
      os.calls.push('down:throw');
      throw new Error('SendInput 被 UIPI 拦截');
    };
    await expect(
      sendClick(
        os,
        { op: 'send-click', screenX: 10, screenY: 20, button: 'left', clicks: 1, yield: YIELD },
        newOwnState(),
        DEPS,
      ),
    ).rejects.toThrow('SendInput 被 UIPI 拦截');
    expect(os.up).toEqual([]);
  });
});
