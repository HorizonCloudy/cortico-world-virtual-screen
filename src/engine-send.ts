/**
 * foreground send-*（SendInput）的注入流程：让位（waitIdle）、前台窗口安全校验、按键释放兜底。
 *
 * 从 engine-child.ts 拆出以便离线单测：所有系统调用经参数化的 SendOs（真实实现是 engine-win32 模块），
 * 本文件不加载 koffi、不导入任何 `cortico/*`。
 *
 * 安全要点：
 * - send-type / send-key：waitIdle 之前先做一次 foregroundGuard（不满足立即拒绝，不等待）；
 *   waitIdle 返回 yielded:false 之后、真正注入之前再查一次（等待期间用户可能切到主屏窗口）；
 *   send-type 每 16 字符分段发送前也再查一次，失败立即停止并回报已输入字符数。
 * - send-click / send-drag：buttonDown 之后用 try/finally 保证 buttonUp，避免 SendInput 抛错导致真实左键卡在按下状态。
 */
import type { Button, EngineRequest, SendReply } from './ipc.ts';
import type { KeyChord } from './keys.ts';

type ReqOf<T extends EngineRequest['op']> = Extract<EngineRequest, { op: T }>;

/** send-* 需要的 os 子集（真实实现是 engine-win32 模块）。 */
export interface SendOs {
  tick(): number;
  cursor(): { x: number; y: number };
  lastInputTick(): number;
  moveTo(x: number, y: number): void;
  buttonDown(b: Button): void;
  buttonUp(b: Button): void;
  wheel(down: number, right: number): void;
  typeUnicode(text: string): void;
  chord(chordsStrokes: KeyChord): void;
  foregroundGuard(expectDisplayId: string, expectHandle?: string): { ok: true } | { ok: false; reason: string };
}

/** 本引擎进程自己的注入状态（ownTick / ownCursor / movedAt），用于区分「用户动过」与「自己注入造成的移动」。 */
export interface OwnState {
  ownTick: number;
  ownCursor: { x: number; y: number } | null;
  movedAt: number;
}

export function newOwnState(): OwnState {
  return { ownTick: 0, ownCursor: null, movedAt: 0 };
}

/** 可注入的计时依赖（测试用假 sleep / 假 now，避免真实等待）。 */
export interface SendDeps {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const since = (now: number, then: number): number => (now - then) >>> 0;

export function markOwn(os: SendOs, st: OwnState): void {
  st.ownTick = os.tick();
  st.ownCursor = os.cursor();
  st.movedAt = 0;
}

/** 距离用户上次输入过去的毫秒数；没有记录时返回 Infinity。 */
export function userIdleMs(os: SendOs, st: OwnState): number {
  const now = os.tick();
  const cur = os.cursor();
  if (st.ownCursor && (Math.abs(cur.x - st.ownCursor.x) > 2 || Math.abs(cur.y - st.ownCursor.y) > 2)) {
    st.ownCursor = cur;
    st.movedAt = now;
  }
  const last = os.lastInputTick();
  // tick 在 2^32 回绕：前向距离小于 2^31 表示 last 晚于 ownTick
  const afterOwn = st.ownTick === 0 || (since(last, st.ownTick) > 40 && since(last, st.ownTick) < 0x80000000);
  let userAt = afterOwn ? last : 0;
  if (st.movedAt && (!userAt || since(st.movedAt, userAt) < 0x80000000)) userAt = st.movedAt;
  return userAt ? since(now, userAt) : Infinity;
}

async function waitIdle(
  os: SendOs,
  y: { userIdleMs: number; maxWaitMs: number },
  st: OwnState,
  deps: SendDeps,
): Promise<{ yielded: boolean; waitedMs: number }> {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const start = now();
  for (;;) {
    if (userIdleMs(os, st) >= y.userIdleMs) return { yielded: false, waitedMs: now() - start };
    if (now() - start >= y.maxWaitMs) return { yielded: true, waitedMs: now() - start };
    await sleep(100);
  }
}

export async function sendMove(
  os: SendOs,
  req: ReqOf<'send-move'>,
  st: OwnState,
  deps: SendDeps = {},
): Promise<SendReply> {
  const w = await waitIdle(os, req.yield, st, deps);
  if (w.yielded) return { yielded: true, waitedMs: w.waitedMs };
  os.moveTo(req.screenX, req.screenY);
  markOwn(os, st);
  return { yielded: false, waitedMs: w.waitedMs, ok: true };
}

export async function sendClick(
  os: SendOs,
  req: ReqOf<'send-click'>,
  st: OwnState,
  deps: SendDeps = {},
): Promise<SendReply> {
  const sleep = deps.sleep ?? defaultSleep;
  const w = await waitIdle(os, req.yield, st, deps);
  if (w.yielded) return { yielded: true, waitedMs: w.waitedMs };
  const button = req.button === 'right' || req.button === 'middle' ? req.button : 'left';
  const clicks = Math.max(1, Math.min(3, Math.round(Number(req.clicks) || 1)));
  os.moveTo(req.screenX, req.screenY);
  await sleep(40);
  for (let i = 0; i < clicks; i++) {
    os.buttonDown(button);
    try {
      await sleep(15);
    } finally {
      // 无论 sleep 还是后续路径出什么问题，都要抬起按键，避免真实左键卡在按下状态
      try {
        os.buttonUp(button);
      } catch {
        // 抬起失败不覆盖原始错误；SendInput 被拦截时下一次点击前无可做的补救
      }
    }
    if (i < clicks - 1) await sleep(60);
  }
  markOwn(os, st);
  return { yielded: false, waitedMs: w.waitedMs, ok: true };
}

export async function sendDrag(
  os: SendOs,
  req: ReqOf<'send-drag'>,
  st: OwnState,
  deps: SendDeps = {},
): Promise<SendReply> {
  const sleep = deps.sleep ?? defaultSleep;
  const w = await waitIdle(os, req.yield, st, deps);
  if (w.yielded) return { yielded: true, waitedMs: w.waitedMs };
  os.moveTo(req.fromX, req.fromY);
  await sleep(40);
  os.buttonDown('left');
  try {
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      await sleep(16);
      os.moveTo(req.fromX + ((req.toX - req.fromX) * i) / steps, req.fromY + ((req.toY - req.fromY) * i) / steps);
    }
    await sleep(40);
  } finally {
    // SendInput 抛错（UAC/锁屏/更高权限窗口）时也必须抬起左键
    try {
      os.buttonUp('left');
    } catch {
      // 同上：不覆盖原始错误
    }
  }
  markOwn(os, st);
  return { yielded: false, waitedMs: w.waitedMs, ok: true };
}

export async function sendScroll(
  os: SendOs,
  req: ReqOf<'send-scroll'>,
  st: OwnState,
  deps: SendDeps = {},
): Promise<SendReply> {
  const sleep = deps.sleep ?? defaultSleep;
  const w = await waitIdle(os, req.yield, st, deps);
  if (w.yielded) return { yielded: true, waitedMs: w.waitedMs };
  const down = Math.max(-30, Math.min(30, Math.round(Number(req.down) || 0)));
  const right = Math.max(-30, Math.min(30, Math.round(Number(req.right) || 0)));
  os.moveTo(req.screenX, req.screenY);
  await sleep(30);
  const n = Math.max(Math.abs(down), Math.abs(right));
  for (let i = 0; i < n; i++) {
    os.wheel(i < Math.abs(down) ? Math.sign(down) : 0, i < Math.abs(right) ? Math.sign(right) : 0);
    await sleep(30);
  }
  markOwn(os, st);
  return { yielded: false, waitedMs: w.waitedMs, ok: true };
}

export async function sendType(
  os: SendOs,
  req: ReqOf<'send-type'>,
  st: OwnState,
  deps: SendDeps = {},
): Promise<SendReply> {
  const sleep = deps.sleep ?? defaultSleep;
  // 前台窗口安全校验先于让位：不满足立即拒绝（不等待、不注入）
  const guard = os.foregroundGuard(req.expectDisplayId, req.expectHandle);
  if (!guard.ok) return { yielded: false, waitedMs: 0, ok: false, reason: guard.reason };
  const w = await waitIdle(os, req.yield, st, deps);
  if (w.yielded) return { yielded: true, waitedMs: w.waitedMs };
  // 等待期间前台窗口可能已被用户切走：真正注入之前再查一次
  const g2 = os.foregroundGuard(req.expectDisplayId, req.expectHandle);
  if (!g2.ok) return { yielded: false, waitedMs: w.waitedMs, ok: false, reason: g2.reason };
  const chars = [...req.text];
  let typed = 0;
  const chunkDelay = Math.max(0, Number(req.chunkDelayMs) || 0);
  for (let i = 0; i < chars.length; i += 16) {
    if (i > 0) {
      if (userIdleMs(os, st) < 300) break;
      // 分段发送前再确认一次前台窗口仍在目标显示器上
      const g = os.foregroundGuard(req.expectDisplayId, req.expectHandle);
      if (!g.ok) return { yielded: false, waitedMs: w.waitedMs, ok: false, reason: g.reason, typed };
    }
    os.typeUnicode(chars.slice(i, i + 16).join(''));
    typed = Math.min(chars.length, i + 16);
    markOwn(os, st);
    await sleep(chunkDelay);
  }
  return { yielded: false, waitedMs: w.waitedMs, ok: true, typed };
}

export async function sendKey(
  os: SendOs,
  req: ReqOf<'send-key'>,
  st: OwnState,
  deps: SendDeps = {},
): Promise<SendReply> {
  const sleep = deps.sleep ?? defaultSleep;
  const guard = os.foregroundGuard(req.expectDisplayId, req.expectHandle);
  if (!guard.ok) return { yielded: false, waitedMs: 0, ok: false, reason: guard.reason };
  const w = await waitIdle(os, req.yield, st, deps);
  if (w.yielded) return { yielded: true, waitedMs: w.waitedMs };
  // 让位等待结束后再查一次：用户可能在等待期间切到主屏窗口
  const g2 = os.foregroundGuard(req.expectDisplayId, req.expectHandle);
  if (!g2.ok) return { yielded: false, waitedMs: w.waitedMs, ok: false, reason: g2.reason };
  for (const chordStrokes of req.chords ?? []) {
    if (!Array.isArray(chordStrokes) || chordStrokes.length === 0) continue;
    os.chord(chordStrokes);
    await sleep(40);
  }
  markOwn(os, st);
  return { yielded: false, waitedMs: w.waitedMs, ok: true };
}
