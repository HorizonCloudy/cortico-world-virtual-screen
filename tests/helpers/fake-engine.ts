/**
 * 离线测试用的假引擎:记录每个 EngineRequest,按 op 返回预置数据。
 * 不加载 koffi、不碰真实显示器/窗口,只验证 World 的请求序列与回执。
 */
import type { EngineLike, EngineRequest, RawWindow } from '../../src/ipc.ts';
import type { RawDisplay } from '../../src/display.ts';

export interface CaptureReply {
  width: number;
  height: number;
  scale: number;
  jpeg: Uint8Array;
  allBlack: boolean;
}

export interface PostReply {
  ok: boolean;
  postedTo?: string;
  reason?: string;
}

export interface SendReply {
  yielded: boolean;
  waitedMs: number;
  ok?: boolean;
  reason?: string;
  typed?: number;
}

export const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);

/** 两块屏:主屏在 (0,0),副屏在 (1920,0)。排序后编号 1=主屏、2=副屏。 */
export const TWO_DISPLAYS: RawDisplay[] = [
  { id: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 },
  { id: '\\\\.\\DISPLAY2', primary: false, x: 1920, y: 0, width: 2560, height: 1440 },
];

/** 只有主屏一块。 */
export const ONE_DISPLAY: RawDisplay[] = [
  { id: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 },
];

/** 两个窗口:0x10 在主屏(中心 500,400),0x20 在副屏(中心 2320,250)。 */
export const TWO_WINDOWS: RawWindow[] = [
  { handle: '0x10', title: '记事本 - 主屏', pid: 100, rect: { x: 100, y: 100, width: 800, height: 600 }, minimized: false, foreground: false },
  { handle: '0x20', title: '记事本 - 副屏', pid: 200, rect: { x: 2020, y: 50, width: 600, height: 400 }, minimized: false, foreground: true },
];

export interface FakeEngineOptions {
  displays?: RawDisplay[];
  windows?: RawWindow[];
  capture?: Partial<CaptureReply>;
  post?: PostReply;
  send?: SendReply;
}

export class FakeEngine implements EngineLike {
  requests: EngineRequest[] = [];
  displays: RawDisplay[];
  windows: RawWindow[];
  captureReply: CaptureReply;
  postReply: PostReply;
  sendReply: SendReply;
  /** 返回 Error 则模拟该请求失败。 */
  failOn: ((req: EngineRequest) => Error | null) | null = null;
  closeCalls = 0;
  closed = false;
  /** 给了 closeGate 时,close() 等到它 resolve 才完成;用于验证 stop() 等待引擎关闭。 */
  closeGate: Promise<void> | null = null;

  constructor(opts: FakeEngineOptions = {}) {
    this.displays = (opts.displays ?? TWO_DISPLAYS).map((d) => ({ ...d }));
    this.windows = (opts.windows ?? TWO_WINDOWS).map((w) => ({ ...w, rect: { ...w.rect } }));
    this.captureReply = { width: 1280, height: 720, scale: 0.5, jpeg: FAKE_JPEG, allBlack: false, ...(opts.capture ?? {}) };
    this.postReply = opts.post ?? { ok: true };
    this.sendReply = opts.send ?? { yielded: false, waitedMs: 0 };
  }

  async request<T = unknown>(req: EngineRequest): Promise<T> {
    this.requests.push(req);
    const err = this.failOn?.(req) ?? null;
    if (err) throw err;
    return this.reply(req) as T;
  }

  async close(): Promise<void> {
    this.closeCalls++;
    if (this.closeGate) await this.closeGate;
    this.closed = true;
  }

  ops(): string[] {
    return this.requests.map((r) => r.op);
  }

  of(op: EngineRequest['op']): EngineRequest[] {
    return this.requests.filter((r) => r.op === op);
  }

  last(op: EngineRequest['op']): EngineRequest | undefined {
    const list = this.of(op);
    return list[list.length - 1];
  }

  private reply(req: EngineRequest): unknown {
    switch (req.op) {
      case 'displays':
        return { displays: this.displays.map((d) => ({ ...d })) };
      case 'capture': {
        const display = this.displays.find((d) => d.id === req.displayId) ?? this.displays[0];
        return {
          displays: this.displays.map((d) => ({ ...d })),
          display: display ? { ...display } : undefined,
          width: this.captureReply.width,
          height: this.captureReply.height,
          scale: this.captureReply.scale,
          jpeg: this.captureReply.jpeg,
          allBlack: this.captureReply.allBlack,
        };
      }
      case 'windows':
        return {
          displays: this.displays.map((d) => ({ ...d })),
          windows: this.windows.map((w) => ({ ...w, rect: { ...w.rect } })),
        };
      case 'move-window': {
        const win = this.windows.find((w) => w.handle === req.handle);
        const rect = {
          x: req.x,
          y: req.y,
          width: req.width ?? win?.rect.width ?? 0,
          height: req.height ?? win?.rect.height ?? 0,
        };
        if (win) win.rect = { ...rect };
        return { rect };
      }
      case 'post-click':
      case 'post-move':
      case 'post-drag':
      case 'post-scroll':
      case 'post-type':
      case 'post-key':
        return { ...this.postReply };
      case 'send-move':
      case 'send-click':
      case 'send-drag':
      case 'send-scroll':
      case 'send-type':
      case 'send-key':
        return { ...this.sendReply };
    }
  }
}
