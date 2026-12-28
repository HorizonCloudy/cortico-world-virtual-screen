/**
 * 引擎子进程入口：独占所有操作系统调用（koffi 只在收到首个请求时由本文件动态 import），
 * 原生崩溃只带走本进程，主进程按 EngineClient 的策略重启。不导入任何 `cortico/*`。
 *
 * 消息协议（fork + advanced 序列化）：主进程发 `{ id, req }`，本进程回 `{ id, ok: true, value }`
 * 或 `{ id, ok: false, error }`；请求级异常都转 error 响应，不让子进程退出。
 * 请求串行处理（Promise 队列）：避免并发的输入工具交错污染 ownTick/ownCursor 与连续输入时序。
 *
 * foreground send-* 的让位、前台窗口校验与按键释放兜底在 engine-send.ts（可离线单测）。
 */
import type { ChildToMain, EngineRequest, MainToChild } from './ipc.ts';
import {
  newOwnState,
  sendClick,
  sendDrag,
  sendKey,
  sendMove,
  sendScroll,
  sendType,
  type SendOs,
} from './engine-send.ts';

type Os = typeof import('./engine-win32.ts');

let osPromise: Promise<Os> | null = null;

function getOs(): Promise<Os> {
  if (!osPromise) {
    // import 失败（如 koffi 缺失/临时故障）时清掉缓存，下一次请求会重试，而不是永久复用同一个 rejected Promise
    osPromise = import('./engine-win32.ts').catch((err) => {
      osPromise = null;
      throw err;
    });
  }
  return osPromise;
}

/** 本进程共享的注入状态（ownTick / ownCursor / movedAt）；请求串行化后不会并发写。 */
const sendState = newOwnState();

async function handle(req: EngineRequest): Promise<unknown> {
  switch (req.op) {
    case 'displays': {
      const os = await getOs();
      return { displays: os.listDisplays() };
    }
    case 'capture': {
      const os = await getOs();
      const displays = os.listDisplays();
      const display = displays.find((d) => d.id === req.displayId);
      if (!display) {
        throw new Error(`找不到显示器 ${req.displayId}；当前显示器：${displays.map((d) => d.id).join('、') || '无'}`);
      }
      return os.captureDisplay(display, req.maxWidth, req.maxHeight, req.quality);
    }
    case 'windows': {
      const os = await getOs();
      const displays = os.listDisplays();
      const windows = os.windows();
      return { displays, windows };
    }
    case 'move-window': {
      const os = await getOs();
      return os.moveWindow({
        handle: req.handle,
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height,
        maximize: req.maximize,
      });
    }
    case 'post-click': {
      const os = await getOs();
      return os.postClick({ screenX: req.screenX, screenY: req.screenY, button: req.button, clicks: req.clicks, handle: req.handle });
    }
    case 'post-move': {
      const os = await getOs();
      return os.postMove({ screenX: req.screenX, screenY: req.screenY, handle: req.handle });
    }
    case 'post-drag': {
      const os = await getOs();
      return os.postDrag({
        fromX: req.fromX,
        fromY: req.fromY,
        toX: req.toX,
        toY: req.toY,
        handle: req.handle,
      });
    }
    case 'post-scroll': {
      const os = await getOs();
      return os.postScroll({
        screenX: req.screenX,
        screenY: req.screenY,
        down: req.down,
        right: req.right,
        handle: req.handle,
      });
    }
    case 'post-type': {
      const os = await getOs();
      return os.postType({ handle: req.handle, text: req.text });
    }
    case 'post-key': {
      const os = await getOs();
      return os.postKey({ handle: req.handle, chords: req.chords });
    }
    case 'send-move': {
      const os: SendOs = await getOs();
      return sendMove(os, req, sendState);
    }
    case 'send-click': {
      const os: SendOs = await getOs();
      return sendClick(os, req, sendState);
    }
    case 'send-drag': {
      const os: SendOs = await getOs();
      return sendDrag(os, req, sendState);
    }
    case 'send-scroll': {
      const os: SendOs = await getOs();
      return sendScroll(os, req, sendState);
    }
    case 'send-type': {
      const os: SendOs = await getOs();
      return sendType(os, req, sendState);
    }
    case 'send-key': {
      const os: SendOs = await getOs();
      return sendKey(os, req, sendState);
    }
    default: {
      const never: never = req;
      throw new Error(`未知引擎请求：${JSON.stringify(never)}`);
    }
  }
}

function reply(msg: ChildToMain): void {
  try {
    process.send?.(msg);
  } catch (err) {
    process.stderr.write(`[engine-child] process.send 失败：${err instanceof Error ? err.message : String(err)}\n`);
  }
}

/** 串行队列：同一时刻只处理一个请求，避免并发输入交错与共享状态互相污染。 */
let queue: Promise<void> = Promise.resolve();

process.on('message', (msg: MainToChild) => {
  if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number' || !msg.req) return;
  queue = queue
    .then(() => handle(msg.req))
    .then(
      (value) => reply({ id: msg.id, ok: true, value }),
      (err: unknown) => reply({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
});

process.on('disconnect', () => process.exit(0));
// 请求级异常已在 handle() 的 then 分支转 error 响应；这里只记录，避免意外把子进程带死
process.on('uncaughtException', (err: Error) => {
  process.stderr.write(`[engine-child] uncaughtException: ${err?.stack ?? String(err)}\n`);
});
process.on('unhandledRejection', (reason: unknown) => {
  process.stderr.write(`[engine-child] unhandledRejection: ${reason instanceof Error ? reason.stack : String(reason)}\n`);
});
