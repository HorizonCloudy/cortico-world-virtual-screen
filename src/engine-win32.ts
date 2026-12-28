/**
 * Win32 引擎（koffi 3.5，仅由 engine-child.ts 动态 import，主进程不加载）：
 *
 * - 进程入口先声明 per-monitor DPI aware v2（SetProcessDpiAwarenessContext(-4)），本模块所有坐标都是物理像素。
 * - 显示器：EnumDisplayMonitors + GetMonitorInfoW（MONITORINFOEXW），id = szDevice（如 `\\.\DISPLAY1`）。
 * - 截图：GetDC(NULL) + CreateCompatibleBitmap + BitBlt(显示器全局物理原点) + GetDIBits（top-down 32bpp BGRA），
 *   再 fitSize + downscaleBgra + encodeJpeg；全黑照实返回 allBlack=true。
 * - 窗口：EnumWindows 过滤不可见/工具窗/隐藏 UWP/无标题窗口；rect 用 DwmGetWindowAttribute 扩展边框，失败退回 GetWindowRect；
 *   handle 用 koffi.address(hwnd).toString(16)，并在 known Map 里保存 hex→hwnd（每次 windows() 刷新）。
 * - 移动窗口：SetWindowPos + SWP_NOZORDER|SWP_NOACTIVATE（不激活；maximize 时铺到目标显示器工作区）。
 * - 后台输入：PostMessageW 定向投递（鼠标客户区坐标 ScreenToClient；滚轮用屏幕坐标 lParam；键盘 WM_KEYDOWN/UP/CHAR），
 *   失败返回 ok:false 与 GetLastError 文本。不动真实光标、不抢焦点，但对 Chrome/Electron、提权窗口、游戏常无效。
 * - 前台输入：SendInput（绝对坐标映射到虚拟桌面 VIRTUALDESK；Unicode 逐码元；组合键按序按、逆序松）。
 * - 前台安全：foregroundGuard 检查当前前台窗口是否在目标显示器上（或等于 expectHandle），不满足则不注入。
 *
 * Win32 调用模式（koffi 结构体、SendInput INPUT、BitBlt/GetDIBits、DWM 窗口矩形）参考 Pal-AI-Lab/cortico-world-cua（MIT）的
 * engine/win32.ts，并按本扩展的虚拟屏/多显示器契约改写（见 THIRD_PARTY_NOTICES.md）。
 */
import koffi from 'koffi';
import type { RawDisplay, Rect } from './display.ts';
import { fitSize, windowOnDisplay } from './display.ts';
import { downscaleBgra, encodeJpeg, isAllBlack } from './image.ts';
import type { Button, MoveWindowReply, PostReply, RawWindow } from './ipc.ts';
import type { KeyChord } from './keys.ts';

const user32 = koffi.load('user32.dll');
const gdi32 = koffi.load('gdi32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwmapi = koffi.load('dwmapi.dll');

koffi.alias('HANDLE', 'void *');
koffi.alias('HWND', 'HANDLE');
koffi.alias('HMONITOR', 'HANDLE');

const POINT = koffi.struct('POINT', { x: 'long', y: 'long' });
const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
const MONITORINFOEXW = koffi.struct('MONITORINFOEXW', {
  cbSize: 'uint32_t',
  rcMonitor: RECT,
  rcWork: RECT,
  dwFlags: 'uint32_t',
  szDevice: koffi.array('uint16_t', 32),
});
const LASTINPUTINFO = koffi.struct('LASTINPUTINFO', { cbSize: 'uint32_t', dwTime: 'uint32_t' });
const BITMAPINFOHEADER = koffi.struct('BITMAPINFOHEADER', {
  biSize: 'uint32_t',
  biWidth: 'int32_t',
  biHeight: 'int32_t',
  biPlanes: 'uint16_t',
  biBitCount: 'uint16_t',
  biCompression: 'uint32_t',
  biSizeImage: 'uint32_t',
  biXPelsPerMeter: 'int32_t',
  biYPelsPerMeter: 'int32_t',
  biClrUsed: 'uint32_t',
  biClrImportant: 'uint32_t',
});
const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
  dx: 'long',
  dy: 'long',
  mouseData: 'uint32_t',
  dwFlags: 'uint32_t',
  time: 'uint32_t',
  dwExtraInfo: 'uintptr_t',
});
const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
  wVk: 'uint16_t',
  wScan: 'uint16_t',
  dwFlags: 'uint32_t',
  time: 'uint32_t',
  dwExtraInfo: 'uintptr_t',
});
const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', { uMsg: 'uint32_t', wParamL: 'uint16_t', wParamH: 'uint16_t' });
const INPUT = koffi.struct('INPUT', {
  type: 'uint32_t',
  u: koffi.union({ mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT }),
});
const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(HWND hwnd, intptr_t lParam)');
const MonitorEnumProc = koffi.proto('bool __stdcall MonitorEnumProc(HANDLE hmon, HANDLE hdc, _In_ RECT *lprc, intptr_t lParam)');

const SetProcessDpiAwarenessContext = user32.func('bool __stdcall SetProcessDpiAwarenessContext(intptr_t value)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');

// 显示器
const EnumDisplayMonitors = user32.func('bool __stdcall EnumDisplayMonitors(HANDLE hdc, void *lprc, MonitorEnumProc *cb, intptr_t lParam)');
const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(HANDLE hmon, _Inout_ MONITORINFOEXW *lpmi)');
const MonitorFromPoint = user32.func('HANDLE __stdcall MonitorFromPoint(POINT pt, uint32_t flags)');

// GDI 截图
const GetDC = user32.func('HANDLE __stdcall GetDC(HWND hwnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(HWND hwnd, HANDLE dc)');
const CreateCompatibleDC = gdi32.func('HANDLE __stdcall CreateCompatibleDC(HANDLE dc)');
const CreateCompatibleBitmap = gdi32.func('HANDLE __stdcall CreateCompatibleBitmap(HANDLE dc, int w, int h)');
const SelectObject = gdi32.func('HANDLE __stdcall SelectObject(HANDLE dc, HANDLE obj)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(HANDLE obj)');
const DeleteDC = gdi32.func('bool __stdcall DeleteDC(HANDLE dc)');
const BitBlt = gdi32.func('bool __stdcall BitBlt(HANDLE dst, int x, int y, int w, int h, HANDLE src, int sx, int sy, uint32_t rop)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(HANDLE dc, HANDLE bmp, uint32_t start, uint32_t lines, void *bits, _Inout_ BITMAPINFOHEADER *bmi, uint32_t usage)');

// 窗口
const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)');
const IsWindow = user32.func('bool __stdcall IsWindow(HWND hwnd)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(HWND hwnd)');
const IsIconic = user32.func('bool __stdcall IsIconic(HWND hwnd)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(HWND hwnd, _Out_ uint16_t *buf, int max)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HWND hwnd, _Out_ RECT *rect)');
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(HWND hwnd, int index)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(HWND hwnd, _Out_ uint32_t *pid)');
const GetForegroundWindow = user32.func('HWND __stdcall GetForegroundWindow()');
const DwmGetWindowAttributeInt = dwmapi.func('long __stdcall DwmGetWindowAttribute(HWND hwnd, uint32_t attr, _Out_ int *value, uint32_t size)');
const DwmGetWindowAttributeRect = dwmapi.func('long __stdcall DwmGetWindowAttribute(HWND hwnd, uint32_t attr, _Out_ RECT *value, uint32_t size)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(HWND hwnd, HWND after, int x, int y, int cx, int cy, uint32_t flags)');

// 后台消息
const WindowFromPoint = user32.func('HWND __stdcall WindowFromPoint(POINT pt)');
const ScreenToClient = user32.func('bool __stdcall ScreenToClient(HWND hwnd, _Inout_ POINT *pt)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(HWND hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)');
const GetLastError = kernel32.func('uint32_t __stdcall GetLastError()');
const FormatMessageW = kernel32.func(
  'uint32_t __stdcall FormatMessageW(uint32_t flags, void *src, uint32_t msgId, uint32_t langId, _Out_ uint16_t *buf, uint32_t size, void *args)',
);

// 前台输入 / 用户活动
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *p)');
const SendInput = user32.func('uint32_t __stdcall SendInput(uint32_t count, INPUT *inputs, int size)');
const GetLastInputInfo = user32.func('bool __stdcall GetLastInputInfo(_Inout_ LASTINPUTINFO *info)');
const GetTickCount = kernel32.func('uint32_t __stdcall GetTickCount()');

// 常量
const SRCCOPY = 0x00cc0020;
const CAPTUREBLT = 0x40000000;
const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;
const MOUSEEVENTF = {
  MOVE: 0x1,
  LEFTDOWN: 0x2,
  LEFTUP: 0x4,
  RIGHTDOWN: 0x8,
  RIGHTUP: 0x10,
  MIDDLEDOWN: 0x20,
  MIDDLEUP: 0x40,
  WHEEL: 0x800,
  HWHEEL: 0x1000,
  VIRTUALDESK: 0x4000,
  ABSOLUTE: 0x8000,
};
const KEYEVENTF = { EXTENDEDKEY: 0x1, KEYUP: 0x2, UNICODE: 0x4 };
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const MONITORINFOF_PRIMARY = 0x1;
const MONITOR_DEFAULTTONEAREST = 2;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;

const WM_MOUSEMOVE = 0x0200;
const WM_LBUTTONDOWN = 0x0201;
const WM_LBUTTONUP = 0x0202;
const WM_LBUTTONDBLCLK = 0x0203;
const WM_RBUTTONDOWN = 0x0204;
const WM_RBUTTONUP = 0x0205;
const WM_RBUTTONDBLCLK = 0x0206;
const WM_MBUTTONDOWN = 0x0207;
const WM_MBUTTONUP = 0x0208;
const WM_MBUTTONDBLCLK = 0x0209;
const WM_MOUSEWHEEL = 0x020a;
const WM_MOUSEHWHEEL = 0x020e;
const WM_KEYDOWN = 0x0100;
const WM_KEYUP = 0x0101;
const WM_CHAR = 0x0102;
const VK_RETURN = 0x0d;
const MK_LBUTTON = 0x0001;
const MK_RBUTTON = 0x0002;
const MK_MBUTTON = 0x0010;

const SM_XVIRTUALSCREEN = 76;
const SM_YVIRTUALSCREEN = 77;
const SM_CXVIRTUALSCREEN = 78;
const SM_CYVIRTUALSCREEN = 79;

/** 进程入口第一件事：per-monitor DPI aware v2，之后所有 API 返回物理像素。 */
SetProcessDpiAwarenessContext(-4);

export interface RcRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface MonitorInfoEx {
  cbSize: number;
  rcMonitor: RcRect;
  rcWork: RcRect;
  dwFlags: number;
  szDevice: number[] | Uint16Array;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function narrow(s: string): string {
  return String(s ?? '');
}

/* ------------------------------------------------------------------ */
/* 显示器                                                              */
/* ------------------------------------------------------------------ */

function wideCharsToString(arr: number[] | Uint16Array | undefined): string {
  if (!arr) return '';
  const codes: number[] = [];
  const len = arr.length;
  for (let i = 0; i < len; i++) {
    const c = arr[i];
    if (c === 0) break;
    codes.push(c);
  }
  return String.fromCharCode(...codes);
}

function readMonitorInfo(hmon: unknown): MonitorInfoEx | null {
  const mi: MonitorInfoEx = {
    cbSize: koffi.sizeof(MONITORINFOEXW),
    rcMonitor: { left: 0, top: 0, right: 0, bottom: 0 },
    rcWork: { left: 0, top: 0, right: 0, bottom: 0 },
    dwFlags: 0,
    szDevice: new Array<number>(32).fill(0),
  };
  if (!GetMonitorInfoW(hmon, mi)) return null;
  return mi;
}

/** 枚举显示器：id=szDevice（如 `\\.\DISPLAY1`），坐标/尺寸为物理像素。 */
export function listDisplays(): RawDisplay[] {
  const out: RawDisplay[] = [];
  const cb = (hmon: unknown, _hdc: unknown, _lprc: unknown, _l: number): boolean => {
    const mi = readMonitorInfo(hmon);
    if (!mi) return true;
    const id = wideCharsToString(mi.szDevice).trim() || `\\\\.\\DISPLAY${out.length + 1}`;
    const rc = mi.rcMonitor;
    out.push({
      id,
      primary: (mi.dwFlags & MONITORINFOF_PRIMARY) !== 0,
      x: rc.left,
      y: rc.top,
      width: rc.right - rc.left,
      height: rc.bottom - rc.top,
    });
    return true;
  };
  const ok = EnumDisplayMonitors(null, null, cb, 0);
  if (!ok && out.length === 0) throw new Error('EnumDisplayMonitors 失败：无法枚举显示器');
  if (out.length === 0) throw new Error('没有枚举到任何显示器');
  return out;
}

/* ------------------------------------------------------------------ */
/* 截图                                                                */
/* ------------------------------------------------------------------ */

export interface CaptureDisplayResult {
  displays: RawDisplay[];
  display: RawDisplay;
  width: number;
  height: number;
  scale: number;
  jpeg: Uint8Array;
  allBlack: boolean;
}

/**
 * 抓取指定显示器（其全局物理矩形 rcMonitor）为 top-down BGRA，再缩放/编码为 JPEG。
 * BitBlt 或 GetDIBits 失败抛错（由 child 转 error 响应）；全黑（锁屏/UAC/受保护内容/配置问题）照实返回 allBlack=true。
 */
export function captureDisplay(display: RawDisplay, maxWidth: number, maxHeight: number, quality: number): CaptureDisplayResult {
  const w = Math.floor(display.width);
  const h = Math.floor(display.height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error(`显示器 ${display.id} 尺寸无效：${display.width}x${display.height}`);
  }
  const screen = GetDC(null);
  if (!screen) throw new Error('GetDC(NULL) 失败：无法获取屏幕设备上下文');
  const mem = CreateCompatibleDC(screen);
  if (!mem) {
    ReleaseDC(null, screen);
    throw new Error('CreateCompatibleDC 失败');
  }
  const bmp = CreateCompatibleBitmap(screen, w, h);
  if (!bmp) {
    DeleteDC(mem);
    ReleaseDC(null, screen);
    throw new Error('CreateCompatibleBitmap 失败');
  }
  const old = SelectObject(mem, bmp);
  let selected = true;
  try {
    if (!BitBlt(mem, 0, 0, w, h, screen, Math.round(display.x), Math.round(display.y), SRCCOPY | CAPTUREBLT)) {
      throw new Error(`BitBlt 失败：无法抓取显示器 ${display.id} 的画面（可能被安全桌面/受保护内容挡住，错误码 ${GetLastError()}）`);
    }
    // MSDN：GetDIBits 时位图不得仍选入 DC——BitBlt 之后先取消选择
    SelectObject(mem, old);
    selected = false;
    const bgra = Buffer.alloc(w * h * 4);
    const header = {
      biSize: koffi.sizeof(BITMAPINFOHEADER),
      biWidth: w,
      biHeight: -h, // 负数 = top-down
      biPlanes: 1,
      biBitCount: 32,
      biCompression: 0,
      biSizeImage: 0,
      biXPelsPerMeter: 0,
      biYPelsPerMeter: 0,
      biClrUsed: 0,
      biClrImportant: 0,
    };
    const lines = GetDIBits(mem, bmp, 0, h, bgra, header, 0);
    if (lines !== h) throw new Error(`GetDIBits 只取到 ${lines}/${h} 行`);
    const allBlack = isAllBlack(bgra);
    const size = fitSize(w, h, maxWidth, maxHeight);
    const rgba = downscaleBgra(bgra, w, h, size.width, size.height);
    const jpeg = encodeJpeg(rgba, size.width, size.height, quality);
    let displays: RawDisplay[];
    try {
      displays = listDisplays();
    } catch {
      displays = [display];
    }
    if (!displays.some((d) => d.id === display.id)) displays = [display, ...displays];
    return {
      displays,
      display,
      width: size.width,
      height: size.height,
      scale: size.scale,
      jpeg,
      allBlack,
    };
  } finally {
    if (selected) SelectObject(mem, old);
    DeleteObject(bmp);
    DeleteDC(mem);
    ReleaseDC(null, screen);
  }
}

/* ------------------------------------------------------------------ */
/* 窗口枚举与定位                                                      */
/* ------------------------------------------------------------------ */

function normHex(s: string): string {
  return narrow(s).trim().toLowerCase().replace(/^0x/, '');
}

function frameRect(hwnd: unknown): Rect {
  const r: RcRect = { left: 0, top: 0, right: 0, bottom: 0 };
  if (DwmGetWindowAttributeRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, r, koffi.sizeof(RECT)) !== 0) {
    GetWindowRect(hwnd, r);
  }
  return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
}

function titleOf(hwnd: unknown, buf?: Uint16Array): string {
  const b = buf ?? new Uint16Array(512);
  const n = GetWindowTextW(hwnd, b, b.length);
  if (n <= 0) return '';
  return String.fromCharCode(...b.subarray(0, n));
}

/** 最近一次 windows() 枚举到的 handle(hex 小写) → hwnd。 */
const known = new Map<string, unknown>();

/** 可见、有标题、未隐藏(UWP cloaked)、非工具窗的顶层窗口，按 z-order 自上而下。 */
export function windows(): RawWindow[] {
  known.clear();
  const fgHwnd = GetForegroundWindow();
  const fg = fgHwnd ? koffi.address(fgHwnd) : null;
  const out: RawWindow[] = [];
  const buf = new Uint16Array(512);
  EnumWindows((hwnd: unknown) => {
    if (!IsWindowVisible(hwnd)) return true;
    if (Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) & WS_EX_TOOLWINDOW) return true;
    const cloaked = [0];
    if (DwmGetWindowAttributeInt(hwnd, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0] !== 0) return true;
    const title = titleOf(hwnd, buf);
    if (!title) return true;
    const pid = [0];
    GetWindowThreadProcessId(hwnd, pid);
    const address = koffi.address(hwnd);
    if (!address) return true;
    const hex = address.toString(16);
    known.set(hex.toLowerCase(), hwnd);
    out.push({
      handle: hex,
      title,
      pid: pid[0],
      rect: frameRect(hwnd),
      minimized: Boolean(IsIconic(hwnd)),
      foreground: address === fg,
    });
    return true;
  }, 0);
  return out;
}

function lookupHandle(handle: string): unknown | null {
  const key = normHex(handle);
  if (!key) return null;
  if (!known.has(key)) windows(); // 句柄不在上次枚举里：刷新一次
  return known.get(key) ?? null;
}

export interface MoveWindowRequest {
  handle: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  maximize?: boolean;
}

/**
 * 移动窗口：SetWindowPos + SWP_NOZORDER|SWP_NOACTIVATE（不激活、不抢焦点、不调用 ShowWindow）。
 * maximize=true 时把窗口铺到 (x, y) 所在显示器的工作区（rcWork）。返回移动后的实际边框矩形。
 */
export function moveWindow(req: MoveWindowRequest): MoveWindowReply {
  const hwnd = lookupHandle(req.handle);
  if (!hwnd || !IsWindow(hwnd)) {
    throw new Error(`找不到句柄 ${req.handle} 的窗口；请重新调用 display_windows 获取最新句柄`);
  }
  const flags = SWP_NOZORDER | SWP_NOACTIVATE;
  if (req.maximize) {
    let work: RcRect | null = null;
    try {
      const hm = MonitorFromPoint({ x: Math.round(req.x), y: Math.round(req.y) }, MONITOR_DEFAULTTONEAREST);
      if (hm) {
        const mi = readMonitorInfo(hm);
        if (mi) work = mi.rcWork;
      }
    } catch {
      work = null;
    }
    const left = work ? work.left : Math.round(req.x);
    const top = work ? work.top : Math.round(req.y);
    const w = work ? work.right - work.left : Math.max(1, Math.round(req.width ?? 0));
    const h = work ? work.bottom - work.top : Math.max(1, Math.round(req.height ?? 0));
    if (!SetWindowPos(hwnd, null, left, top, w, h, flags)) {
      throw new Error(`SetWindowPos(铺满工作区) 失败：${lastErrorText()}`);
    }
  } else {
    const cur = frameRect(hwnd);
    const w = req.width !== undefined ? Math.round(req.width) : cur.width;
    const h = req.height !== undefined ? Math.round(req.height) : cur.height;
    if (!SetWindowPos(hwnd, null, Math.round(req.x), Math.round(req.y), w, h, flags)) {
      throw new Error(`SetWindowPos 失败：${lastErrorText()}`);
    }
  }
  return { rect: frameRect(hwnd) };
}

/* ------------------------------------------------------------------ */
/* 错误文本与坐标小工具                                                */
/* ------------------------------------------------------------------ */

function lastErrorText(): string {
  const code = Number(GetLastError()) >>> 0;
  if (!code) return 'GetLastError=0';
  try {
    const buf = new Uint16Array(256);
    const flags = 0x1000 | 0x0200; // FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS
    const n = FormatMessageW(flags, null, code, 0, buf, buf.length, null);
    if (n > 0) {
      const msg = String.fromCharCode(...buf.subarray(0, n)).replace(/[\r\n]+/g, ' ').trim();
      if (msg) return `GetLastError=${code}（${msg}）`;
    }
  } catch {
    // 退回数字错误码
  }
  return `GetLastError=${code}`;
}

function makeLParam(x: number, y: number): number {
  return (((Math.round(y) & 0xffff) << 16) | (Math.round(x) & 0xffff)) >>> 0;
}

interface TargetHwnd {
  ok: true;
  hwnd: unknown;
  hex: string;
}

function resolvePostTarget(handle: string | undefined, screenX?: number, screenY?: number): TargetHwnd | { ok: false; reason: string } {
  if (typeof handle === 'string' && handle.trim()) {
    const hwnd = lookupHandle(handle);
    if (!hwnd || !IsWindow(hwnd)) {
      return { ok: false, reason: `找不到句柄 ${handle} 的窗口（请先 display_windows 获取最新句柄）` };
    }
    const addr = koffi.address(hwnd);
    if (!addr) return { ok: false, reason: `句柄 ${handle} 对应空窗口` };
    return { ok: true, hwnd, hex: addr.toString(16) };
  }
  if (typeof screenX !== 'number' || typeof screenY !== 'number' || !Number.isFinite(screenX) || !Number.isFinite(screenY)) {
    return { ok: false, reason: '缺少窗口句柄，且屏幕坐标无效' };
  }
  const hwnd = WindowFromPoint({ x: Math.round(screenX), y: Math.round(screenY) });
  if (!hwnd) return { ok: false, reason: `屏幕坐标 (${screenX}, ${screenY}) 没有窗口（落点无窗口）` };
  const addr = koffi.address(hwnd);
  if (!addr) return { ok: false, reason: `屏幕坐标 (${screenX}, ${screenY}) 的窗口句柄为空` };
  return { ok: true, hwnd, hex: addr.toString(16) };
}

function toClient(hwnd: unknown, screenX: number, screenY: number): { x: number; y: number } | null {
  const pt = { x: Math.round(screenX), y: Math.round(screenY) };
  if (!ScreenToClient(hwnd, pt)) return null;
  return { x: pt.x, y: pt.y };
}

function postMsg(hwnd: unknown, msg: number, wParam: number, lParam: number): boolean {
  return Boolean(PostMessageW(hwnd, msg, wParam, lParam));
}

/**
 * 各鼠标键的后台消息：down=首击按下，dbl=第 2/3 次按下用的 DBLCLK 消息，up=抬起，wp=按下时的 wParam。
 * Windows 不会为 PostMessage 自动合成双击消息，所以连击时手动发 WM_*DBLCLK。
 */
const BUTTON_MSGS: Record<Button, { down: number; dbl: number; up: number; wp: number }> = {
  left: { down: WM_LBUTTONDOWN, dbl: WM_LBUTTONDBLCLK, up: WM_LBUTTONUP, wp: MK_LBUTTON },
  right: { down: WM_RBUTTONDOWN, dbl: WM_RBUTTONDBLCLK, up: WM_RBUTTONUP, wp: MK_RBUTTON },
  middle: { down: WM_MBUTTONDOWN, dbl: WM_MBUTTONDBLCLK, up: WM_MBUTTONUP, wp: MK_MBUTTON },
};

/* ------------------------------------------------------------------ */
/* 后台输入（PostMessageW）                                            */
/* ------------------------------------------------------------------ */

export async function postClick(req: {
  screenX: number;
  screenY: number;
  button: Button;
  clicks: number;
  handle?: string;
}): Promise<PostReply> {
  const target = resolvePostTarget(req.handle, req.screenX, req.screenY);
  if (!target.ok) return { ok: false, reason: target.reason };
  const pt = toClient(target.hwnd, req.screenX, req.screenY);
  if (!pt) return { ok: false, reason: 'ScreenToClient 失败：无法把屏幕坐标换算成客户区坐标' };
  const lp = makeLParam(pt.x, pt.y);
  if (!postMsg(target.hwnd, WM_MOUSEMOVE, 0, lp)) {
    return { ok: false, reason: `PostMessageW(WM_MOUSEMOVE) 失败：${lastErrorText()}` };
  }
  const msgs = BUTTON_MSGS[req.button] ?? BUTTON_MSGS.left;
  const clicks = Math.max(1, Math.min(3, Math.round(Number(req.clicks) || 1)));
  for (let i = 0; i < clicks; i++) {
    // 第 1 次按下发 WM_*BUTTONDOWN；第 2、3 次发对应的 WM_*DBLCLK（连击消息序列，不保证所有应用识别为系统双击）
    const downMsg = i === 0 ? msgs.down : msgs.dbl;
    if (!postMsg(target.hwnd, downMsg, msgs.wp, lp)) {
      return { ok: false, reason: `PostMessageW(button down 0x${downMsg.toString(16)}) 失败：${lastErrorText()}` };
    }
    await sleep(15);
    if (!postMsg(target.hwnd, msgs.up, 0, lp)) {
      return { ok: false, reason: `PostMessageW(button up 0x${msgs.up.toString(16)}) 失败：${lastErrorText()}` };
    }
    if (i < clicks - 1) await sleep(60);
  }
  return { ok: true, postedTo: target.hex };
}

export function postMove(req: { screenX: number; screenY: number; handle?: string }): PostReply {
  const target = resolvePostTarget(req.handle, req.screenX, req.screenY);
  if (!target.ok) return { ok: false, reason: target.reason };
  const pt = toClient(target.hwnd, req.screenX, req.screenY);
  if (!pt) return { ok: false, reason: 'ScreenToClient 失败：无法把屏幕坐标换算成客户区坐标' };
  if (!postMsg(target.hwnd, WM_MOUSEMOVE, 0, makeLParam(pt.x, pt.y))) {
    return { ok: false, reason: `PostMessageW(WM_MOUSEMOVE) 失败：${lastErrorText()}` };
  }
  return { ok: true, postedTo: target.hex };
}

export async function postDrag(req: {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  handle?: string;
}): Promise<PostReply> {
  const target = resolvePostTarget(req.handle, req.fromX, req.fromY);
  if (!target.ok) return { ok: false, reason: target.reason };
  const a = toClient(target.hwnd, req.fromX, req.fromY);
  const b = toClient(target.hwnd, req.toX, req.toY);
  if (!a || !b) return { ok: false, reason: 'ScreenToClient 失败：无法把屏幕坐标换算成客户区坐标' };
  if (!postMsg(target.hwnd, WM_MOUSEMOVE, 0, makeLParam(a.x, a.y))) {
    return { ok: false, reason: `PostMessageW(WM_MOUSEMOVE) 失败：${lastErrorText()}` };
  }
  await sleep(10);
  if (!postMsg(target.hwnd, WM_LBUTTONDOWN, MK_LBUTTON, makeLParam(a.x, a.y))) {
    return { ok: false, reason: `PostMessageW(WM_LBUTTONDOWN) 失败：${lastErrorText()}` };
  }
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await sleep(15);
    const x = Math.round(a.x + ((b.x - a.x) * i) / steps);
    const y = Math.round(a.y + ((b.y - a.y) * i) / steps);
    if (!postMsg(target.hwnd, WM_MOUSEMOVE, MK_LBUTTON, makeLParam(x, y))) {
      return { ok: false, reason: `PostMessageW(WM_MOUSEMOVE, MK_LBUTTON) 失败：${lastErrorText()}` };
    }
  }
  await sleep(15);
  if (!postMsg(target.hwnd, WM_LBUTTONUP, 0, makeLParam(b.x, b.y))) {
    return { ok: false, reason: `PostMessageW(WM_LBUTTONUP) 失败：${lastErrorText()}` };
  }
  return { ok: true, postedTo: target.hex };
}

export async function postScroll(req: {
  screenX: number;
  screenY: number;
  down: number;
  right: number;
  handle?: string;
}): Promise<PostReply> {
  const target = resolvePostTarget(req.handle, req.screenX, req.screenY);
  if (!target.ok) return { ok: false, reason: target.reason };
  const pt = toClient(target.hwnd, req.screenX, req.screenY);
  if (!pt) return { ok: false, reason: 'ScreenToClient 失败：无法把屏幕坐标换算成客户区坐标' };
  if (!postMsg(target.hwnd, WM_MOUSEMOVE, 0, makeLParam(pt.x, pt.y))) {
    return { ok: false, reason: `PostMessageW(WM_MOUSEMOVE) 失败：${lastErrorText()}` };
  }
  // 滚轮消息的 lParam 用屏幕坐标（Windows 约定），wParam 高字为有符号 delta（每格 ±120）
  const wheelLp = makeLParam(req.screenX, req.screenY);
  const downNotches = Math.max(-30, Math.min(30, Math.round(Number(req.down) || 0)));
  const rightNotches = Math.max(-30, Math.min(30, Math.round(Number(req.right) || 0)));
  // down 为正 = 向下滚 = WHEEL delta 为负；right 为正 = 向右滚 = HWHEEL delta 为正
  for (let i = 0; i < Math.abs(downNotches); i++) {
    const delta = downNotches > 0 ? -120 : 120;
    const wp = ((delta & 0xffff) << 16) >>> 0;
    if (!postMsg(target.hwnd, WM_MOUSEWHEEL, wp, wheelLp)) {
      return { ok: false, reason: `PostMessageW(WM_MOUSEWHEEL) 失败：${lastErrorText()}` };
    }
    await sleep(10);
  }
  for (let i = 0; i < Math.abs(rightNotches); i++) {
    const delta = rightNotches > 0 ? 120 : -120;
    const wp = ((delta & 0xffff) << 16) >>> 0;
    if (!postMsg(target.hwnd, WM_MOUSEHWHEEL, wp, wheelLp)) {
      return { ok: false, reason: `PostMessageW(WM_MOUSEHWHEEL) 失败：${lastErrorText()}` };
    }
    await sleep(10);
  }
  return { ok: true, postedTo: target.hex };
}

export function postType(req: { handle: string; text: string }): PostReply {
  const target = resolvePostTarget(req.handle);
  if (!target.ok) return { ok: false, reason: target.reason };
  const text = narrow(req.text);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\r') continue;
    if (ch === '\n') {
      if (!postMsg(target.hwnd, WM_KEYDOWN, VK_RETURN, 1)) {
        return { ok: false, reason: `PostMessageW(WM_KEYDOWN VK_RETURN) 失败：${lastErrorText()}` };
      }
      if (!postMsg(target.hwnd, WM_KEYUP, VK_RETURN, 0xc0000001)) {
        return { ok: false, reason: `PostMessageW(WM_KEYUP VK_RETURN) 失败：${lastErrorText()}` };
      }
      continue;
    }
    const unit = text.charCodeAt(i);
    if (!postMsg(target.hwnd, WM_CHAR, unit, 1)) {
      return { ok: false, reason: `PostMessageW(WM_CHAR 0x${unit.toString(16)}) 失败：${lastErrorText()}` };
    }
  }
  return { ok: true, postedTo: target.hex };
}

export async function postKey(req: { handle: string; chords: KeyChord[] }): Promise<PostReply> {
  const target = resolvePostTarget(req.handle);
  if (!target.ok) return { ok: false, reason: target.reason };
  const chords = Array.isArray(req.chords) ? req.chords : [];
  for (const chord of chords) {
    if (!Array.isArray(chord) || chord.length === 0) continue;
    for (const k of chord) {
      const extended = k.extended ? 0x01000000 : 0;
      if (!postMsg(target.hwnd, WM_KEYDOWN, k.vk, 1 | extended)) {
        return { ok: false, reason: `PostMessageW(WM_KEYDOWN vk=0x${k.vk.toString(16)}) 失败：${lastErrorText()}` };
      }
      await sleep(8);
    }
    const reversed = [...chord].reverse();
    for (const k of reversed) {
      const extended = k.extended ? 0x01000000 : 0;
      if (!postMsg(target.hwnd, WM_KEYUP, k.vk, 0xc0000001 | extended)) {
        return { ok: false, reason: `PostMessageW(WM_KEYUP vk=0x${k.vk.toString(16)}) 失败：${lastErrorText()}` };
      }
      await sleep(8);
    }
    await sleep(20);
  }
  return { ok: true, postedTo: target.hex };
}

/* ------------------------------------------------------------------ */
/* 前台输入（SendInput）与用户活动                                     */
/* ------------------------------------------------------------------ */

export function cursor(): { x: number; y: number } {
  const p = { x: 0, y: 0 };
  GetCursorPos(p);
  return p;
}

/** 最近一次任意来源输入的 tick（毫秒，自开机起，2^32 回绕）。 */
export function lastInputTick(): number {
  const info = { cbSize: koffi.sizeof(LASTINPUTINFO), dwTime: 0 };
  GetLastInputInfo(info);
  return info.dwTime;
}

export function tick(): number {
  return GetTickCount();
}

function virtualScreen(): { x: number; y: number; width: number; height: number } {
  return {
    x: GetSystemMetrics(SM_XVIRTUALSCREEN),
    y: GetSystemMetrics(SM_YVIRTUALSCREEN),
    width: GetSystemMetrics(SM_CXVIRTUALSCREEN),
    height: GetSystemMetrics(SM_CYVIRTUALSCREEN),
  };
}

function sendInputs(inputs: unknown[]): void {
  if (!inputs.length) return;
  const sent = SendInput(inputs.length, inputs, koffi.sizeof(INPUT));
  if (sent !== inputs.length) {
    throw new Error(`SendInput 只送出 ${sent}/${inputs.length} 个事件（可能被更高权限的窗口挡住或桌面被锁定）`);
  }
}

const mouse = (dwFlags: number, dx = 0, dy = 0, mouseData = 0) => ({
  type: INPUT_MOUSE,
  u: { mi: { dx, dy, mouseData, dwFlags, time: 0, dwExtraInfo: 0 } },
});

/** 绝对坐标移动到虚拟桌面物理坐标 (x, y)。 */
export function moveTo(x: number, y: number): void {
  const vs = virtualScreen();
  const nx = Math.max(0, Math.min(65535, Math.round(((x - vs.x) * 65535) / Math.max(1, vs.width - 1))));
  const ny = Math.max(0, Math.min(65535, Math.round(((y - vs.y) * 65535) / Math.max(1, vs.height - 1))));
  sendInputs([mouse(MOUSEEVENTF.MOVE | MOUSEEVENTF.ABSOLUTE | MOUSEEVENTF.VIRTUALDESK, nx, ny)]);
}

const BUTTON_FLAGS: Record<Button, [number, number]> = {
  left: [MOUSEEVENTF.LEFTDOWN, MOUSEEVENTF.LEFTUP],
  right: [MOUSEEVENTF.RIGHTDOWN, MOUSEEVENTF.RIGHTUP],
  middle: [MOUSEEVENTF.MIDDLEDOWN, MOUSEEVENTF.MIDDLEUP],
};

export function buttonDown(b: Button): void {
  sendInputs([mouse((BUTTON_FLAGS[b] ?? BUTTON_FLAGS.left)[0])]);
}

export function buttonUp(b: Button): void {
  sendInputs([mouse((BUTTON_FLAGS[b] ?? BUTTON_FLAGS.left)[1])]);
}

/** 一格滚轮：down 为正向下（WHEEL delta=-120）；right 为正向右（HWHEEL delta=+120）。 */
export function wheel(down: number, right: number): void {
  const inputs: unknown[] = [];
  if (down) inputs.push(mouse(MOUSEEVENTF.WHEEL, 0, 0, (-down * 120) >>> 0));
  if (right) inputs.push(mouse(MOUSEEVENTF.HWHEEL, 0, 0, (right * 120) >>> 0));
  sendInputs(inputs);
}

const keyInput = (vk: number, up: boolean, extended: boolean) => ({
  type: INPUT_KEYBOARD,
  u: {
    ki: {
      wVk: vk,
      wScan: 0,
      dwFlags: (up ? KEYEVENTF.KEYUP : 0) | (extended ? KEYEVENTF.EXTENDEDKEY : 0),
      time: 0,
      dwExtraInfo: 0,
    },
  },
});

/** 按 chords 顺序：每个 chord 按序按下，再逆序松开。 */
export function chord(chordsStrokes: KeyChord): void {
  sendInputs([
    ...chordsStrokes.map((k) => keyInput(k.vk, false, k.extended)),
    ...[...chordsStrokes].reverse().map((k) => keyInput(k.vk, true, k.extended)),
  ]);
}

/** 以 Unicode 键入（与键盘布局/输入法无关）；\n 发回车，\r 忽略。 */
export function typeUnicode(text: string): void {
  const inputs: unknown[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') {
      inputs.push(keyInput(VK_RETURN, false, false), keyInput(VK_RETURN, true, false));
      continue;
    }
    if (ch === '\r') continue;
    const unit = text.charCodeAt(i);
    inputs.push({
      type: INPUT_KEYBOARD,
      u: { ki: { wVk: 0, wScan: unit, dwFlags: KEYEVENTF.UNICODE, time: 0, dwExtraInfo: 0 } },
    });
    inputs.push({
      type: INPUT_KEYBOARD,
      u: { ki: { wVk: 0, wScan: unit, dwFlags: KEYEVENTF.UNICODE | KEYEVENTF.KEYUP, time: 0, dwExtraInfo: 0 } },
    });
  }
  sendInputs(inputs);
}

/**
 * send-type / send-key 的前台安全校验：
 * 当前前台窗口必须等于 expectHandle（若给了），或它的扩展边框中心落在 expectDisplayId 对应显示器内；
 * 否则拒绝注入，避免把键盘输入打给用户主屏的窗口。
 */
export function foregroundGuard(
  expectDisplayId: string,
  expectHandle?: string,
): { ok: true } | { ok: false; reason: string } {
  const deny = (why: string): { ok: false; reason: string } => ({
    ok: false,
    reason: `前台窗口不在目标显示器上（为避免把键盘输入打给用户主屏窗口，已拒绝；先 display_click 目标窗口或改用背景模式）：${why}`,
  });
  const fg = GetForegroundWindow();
  if (!fg) return deny('当前没有前台窗口');
  const addr = koffi.address(fg);
  if (!addr) return deny('当前没有前台窗口');
  const fgHex = addr.toString(16).toLowerCase();
  if (expectHandle && normHex(expectHandle) === fgHex) return { ok: true };
  let displays: RawDisplay[];
  try {
    displays = listDisplays();
  } catch (err) {
    return deny(`无法枚举显示器：${err instanceof Error ? err.message : String(err)}`);
  }
  const target = displays.find((d) => d.id.toLowerCase() === narrow(expectDisplayId).trim().toLowerCase());
  if (!target) return deny(`找不到目标显示器 ${expectDisplayId}`);
  const rect = frameRect(fg);
  if (!windowOnDisplay(rect, target)) {
    return deny(`前台窗口 ${fgHex}「${titleOf(fg)}」不在目标显示器 ${target.id} 上`);
  }
  return { ok: true };
}
