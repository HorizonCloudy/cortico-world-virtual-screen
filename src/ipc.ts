/**
 * 主进程 ↔ 引擎子进程的 IPC 消息类型（fork + advanced 序列化）。
 * 纯类型文件：不导入宿主 API，不加载 koffi。
 */
import type { RawDisplay, Rect } from './display.ts';
import type { KeyChord } from './keys.ts';

export type Button = 'left' | 'right' | 'middle';

/** foreground 让位参数：用户需静止 userIdleMs，最多等 maxWaitMs。 */
export interface YieldCfg {
  userIdleMs: number;
  maxWaitMs: number;
}

/** 窗口信息（rect 为虚拟桌面全局物理像素）。 */
export interface RawWindow {
  /** 十六进制句柄（无 0x 前缀，如 `1a0b2c`；测试假引擎可用 `0x20` 形式，原样传递）。 */
  handle: string;
  title: string;
  pid: number;
  rect: Rect;
  minimized: boolean;
  foreground: boolean;
}

/** 引擎截图回执。 */
export interface CaptureResult {
  displays: RawDisplay[];
  display?: RawDisplay;
  width: number;
  height: number;
  scale: number;
  jpeg: Uint8Array;
  allBlack: boolean;
}

/** 后台 PostMessage 投递结果。 */
export interface PostReply {
  ok: boolean;
  postedTo?: string;
  reason?: string;
}

/** 前台 SendInput 结果。 */
export interface SendReply {
  /** 用户不空闲导致未执行。 */
  yielded: boolean;
  waitedMs: number;
  /** false = 被前台窗口安全校验/注入失败拒绝；缺省视为成功。 */
  ok?: boolean;
  reason?: string;
  /** send-type：实际打出的字符数。 */
  typed?: number;
}

export interface MoveWindowReply {
  rect: Rect;
}

export type EngineRequest =
  | { op: 'displays' }
  | { op: 'capture'; displayId: string; maxWidth: number; maxHeight: number; quality: number }
  | { op: 'windows' }
  | {
      op: 'move-window';
      handle: string;
      x: number;
      y: number;
      width?: number;
      height?: number;
      maximize?: boolean;
    }
  | { op: 'post-click'; screenX: number; screenY: number; button: Button; clicks: number; handle?: string }
  | { op: 'post-move'; screenX: number; screenY: number; handle?: string }
  | { op: 'post-drag'; fromX: number; fromY: number; toX: number; toY: number; handle?: string }
  | { op: 'post-scroll'; screenX: number; screenY: number; down: number; right: number; handle?: string }
  | { op: 'post-type'; handle: string; text: string }
  | { op: 'post-key'; handle: string; chords: KeyChord[] }
  | { op: 'send-move'; screenX: number; screenY: number; yield: YieldCfg }
  | { op: 'send-click'; screenX: number; screenY: number; button: Button; clicks: number; yield: YieldCfg }
  | { op: 'send-drag'; fromX: number; fromY: number; toX: number; toY: number; yield: YieldCfg }
  | { op: 'send-scroll'; screenX: number; screenY: number; down: number; right: number; yield: YieldCfg }
  | {
      op: 'send-type';
      text: string;
      chunkDelayMs: number;
      yield: YieldCfg;
      expectDisplayId: string;
      expectHandle?: string;
    }
  | {
      op: 'send-key';
      chords: KeyChord[];
      yield: YieldCfg;
      expectDisplayId: string;
      expectHandle?: string;
    };

/** 主进程侧的引擎接口（真实实现是 EngineClient，测试里是 FakeEngine）。 */
export interface EngineLike {
  request<T = unknown>(req: EngineRequest): Promise<T>;
  close(): Promise<void>;
}

export type MainToChild = { id: number; req: EngineRequest };
export type ChildToMain = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };
