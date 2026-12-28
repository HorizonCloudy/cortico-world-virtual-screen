/**
 * 显示器编号、排列签名、缩放适配与坐标换算（纯函数，不碰系统 API）。
 *
 * 约定：
 * - 显示器从 1 起编号，按 x 升序、再按 y 升序（从左到右、从上到下）。
 * - 所有几何量均为物理像素；RawDisplay 的 x/y 是虚拟桌面全局坐标。
 * - 工具里 `display_move_window` 的 x/y/width/height 是「目标显示器物理像素、相对该显示器左上角」。
 * - 输入类坐标是最近一张 `display_capture` 截图的像素：物理 = 显示器原点 + floor(截图像素 / scale)（钳到屏内）。
 */

export interface RawDisplay {
  /** 显示器设备 id，如 `\\.\DISPLAY1`。 */
  id: string;
  primary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IndexedDisplay extends RawDisplay {
  /** 1 起编号。 */
  index: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 最近一张截图的坐标系描述。 */
export interface ShotView {
  /** 截图所属显示器编号（1 起）。 */
  display: number;
  /** 截图时的显示器排列签名。 */
  layout: string;
  /** 截图像素宽。 */
  width: number;
  /** 截图像素高。 */
  height: number;
  /** 截图像素 / 物理像素。 */
  scale: number;
}

/** 排序并编号，返回新数组（不修改入参、不往原对象上挂 index）。 */
export function orderedDisplays(list: readonly RawDisplay[]): IndexedDisplay[] {
  return [...list]
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y !== b.y ? a.y - b.y : a.id.localeCompare(b.id)))
    .map((d, i) => ({ ...d, index: i + 1 }));
}

/** 排列签名：按编号顺序 `id@x,y,WxH` 用 `|` 连接；空列表为空串。 */
export function layoutOf(displays: readonly IndexedDisplay[]): string {
  return displays.map((d) => `${d.id}@${d.x},${d.y},${d.width}x${d.height}`).join('|');
}

export interface FitResult {
  width: number;
  height: number;
  scale: number;
}

/** 缩放到 maxWidth×maxHeight 以内，不放大；scale=截图像素/物理像素。 */
export function fitSize(width: number, height: number, maxWidth: number, maxHeight: number): FitResult {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

export type TargetResolution =
  | { ok: true; display: IndexedDisplay; warning?: string }
  | { ok: false; reason: string };

function availableText(displays: readonly IndexedDisplay[]): string {
  if (!displays.length) return '（没有检测到显示器）';
  return displays.map((d) => `${d.index}=${d.id}${d.primary ? '（主屏）' : ''}`).join('，');
}

/**
 * 解析目标显示器。target 为空=自动（首选非主屏，没有则主屏并警告）；
 * 也接受 `primary`、`secondary`、1 起序号字符串、精确 id（不做子串匹配）。
 */
export function resolveTargetDisplay(displays: readonly IndexedDisplay[], target: string): TargetResolution {
  if (!displays.length) {
    return { ok: false, reason: '没有检测到任何显示器：请检查虚拟显示驱动或副屏连接。' };
  }
  const raw = typeof target === 'string' ? target.trim() : '';
  const lower = raw.toLowerCase();
  const primary = displays.find((d) => d.primary);
  const secondary = displays.find((d) => !d.primary);
  const singleWarning = '当前只有 1 块显示器：目标会落在主屏，可能干扰用户正在使用的桌面；建议安装虚拟显示驱动或接一块副屏。';

  const withPrimaryWarning = (d: IndexedDisplay): TargetResolution => {
    if (!d.primary) return { ok: true, display: d };
    return {
      ok: true,
      display: d,
      warning: displays.length === 1
        ? singleWarning
        : `当前目标是主屏（${d.id}）：操作主屏上的窗口可能干扰用户，请优先选择副屏或虚拟屏。`,
    };
  };

  if (raw === '') {
    const pick = secondary ?? primary ?? displays[0];
    return withPrimaryWarning(pick);
  }
  if (lower === 'primary') {
    if (!primary) return { ok: false, reason: `没有标记为主屏的显示器；可用：${availableText(displays)}` };
    return withPrimaryWarning(primary);
  }
  if (lower === 'secondary') {
    if (secondary) return { ok: true, display: secondary };
    return withPrimaryWarning(primary ?? displays[0]);
  }
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    const hit = displays.find((d) => d.index === n);
    if (!hit) {
      return { ok: false, reason: `显示器编号 ${raw} 不存在；可用：${availableText(displays)}` };
    }
    return withPrimaryWarning(hit);
  }
  // 精确 id 匹配（大小写不敏感，但不是子串）
  const byId = displays.find((d) => d.id.toLowerCase() === lower);
  if (byId) return withPrimaryWarning(byId);
  return { ok: false, reason: `找不到目标显示器「${raw}」；可用：${availableText(displays)}` };
}

export type PointMapping =
  | { ok: true; x: number; y: number }
  | { ok: false; reason: string };

/**
 * 截图像素 (x, y) → 虚拟桌面全局物理坐标。
 * 物理局部位 = floor(x / scale)，钳到显示器宽高上限；越界或非整数拒绝。
 */
export function shotPointToGlobal(displays: readonly IndexedDisplay[], view: ShotView, x: number, y: number): PointMapping {
  const display = displays.find((d) => d.index === view.display);
  if (!display) {
    return { ok: false, reason: `最近一张截图属于显示器 ${view.display}，但该显示器当前不在显示器列表里；请重新 display_capture。` };
  }
  const sizeText = `${view.width}x${view.height}`;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y)) {
    return { ok: false, reason: `坐标越界或不是整数：(${String(x)}, ${String(y)}) 必须是整数像素（截图尺寸 ${sizeText}）。` };
  }
  if (x < 0 || y < 0 || x >= view.width || y >= view.height) {
    return {
      ok: false,
      reason: `坐标越界：(${x}, ${y}) 不在截图范围 0–${view.width - 1}, 0–${view.height - 1} 内（截图尺寸 ${sizeText}）。`,
    };
  }
  const scale = view.scale > 0 ? view.scale : 1;
  const localX = Math.min(display.width - 1, Math.max(0, Math.floor(x / scale)));
  const localY = Math.min(display.height - 1, Math.max(0, Math.floor(y / scale)));
  return { ok: true, x: display.x + localX, y: display.y + localY };
}

/** 窗口矩形（全局物理像素）的中心点是否落在该显示器内（左/上包含，右/下不包含）。 */
export function windowOnDisplay(rect: Rect, display: RawDisplay): boolean {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return cx >= display.x && cx < display.x + display.width && cy >= display.y && cy < display.y + display.height;
}

/** 全局物理矩形 → 显示器局部物理矩形。 */
export function rectToLocal(rect: Rect, display: RawDisplay): Rect {
  return { x: rect.x - display.x, y: rect.y - display.y, width: rect.width, height: rect.height };
}

/** 全局物理矩形 → 截图像素矩形（先转显示器局部，再乘 scale 并四舍五入）。 */
export function rectToShot(rect: Rect, display: RawDisplay, view: ShotView): Rect {
  const local = rectToLocal(rect, display);
  const s = view.scale;
  return {
    x: Math.round(local.x * s),
    y: Math.round(local.y * s),
    width: Math.round(local.width * s),
    height: Math.round(local.height * s),
  };
}
