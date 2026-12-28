/**
 * VirtualScreenWorld：把一块独立目标显示器（虚拟屏或副屏）上的窗口截图与操作暴露成 12 个 display_* 工具。
 *
 * 分层与边界：
 * - 本文件是宿主适配层：工具绑定、截图状态、显示器排列校验、让位/前台校验的回执、动作后截图。
 * - 所有系统调用经 EngineLike（进程内夹具 FakeEngine 或 fork 出来的 engine-child）；本文件不加载 koffi。
 * - 文案不作绝对承诺：background 用 PostMessage 不移动真实光标、不抢焦点，但对 Electron/Chromium、
 *   提权窗口(UIPI)、游戏等常无效，回执如实说明投递结果并给出 foreground/用户手动两种兜底。
 * - 隐私：截图作为 BlobInput 交给宿主 Core 存到 data/media（可在存储页清理）；截屏内容与工具参数会发送给
 *   模型端点并进 toolcalls 日志。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolCallContext, ToolDef, ToolOutcome, WorldHost, WorldWebUiDecl } from 'cortico/core/types.ts';
import type { DeepPartial } from 'cortico/world.ts';
import { VS_CONFIG_GROUP, VS_ID, type VsConfigSection } from './config.ts';
import { VS_TOOL_DECLS } from './tools.ts';
import {
  layoutOf,
  orderedDisplays,
  rectToLocal,
  rectToShot,
  resolveTargetDisplay,
  shotPointToGlobal,
  windowOnDisplay,
  type IndexedDisplay,
  type RawDisplay,
  type ShotView,
} from './display.ts';
import { parseKeySpec } from './keys.ts';
import type {
  Button,
  CaptureResult,
  EngineLike,
  EngineRequest,
  PostReply,
  RawWindow,
  SendReply,
  YieldCfg,
} from './ipc.ts';

const ENV_PROMPT_FILE = fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url));

/** send-type 分段大小与段间停顿（foreground）。 */
const TYPE_CHUNK_SIZE = 16;
const TYPE_CHUNK_DELAY_MS = 20;

export interface VirtualScreenWorldOptions {
  /** `worlds.virtual-screen` 的活引用（热改立即生效）。 */
  cfg: VsConfigSection;
  /** 写回配置（definition.create 传 ctx.persist）。 */
  persist?: (patch: DeepPartial<VsConfigSection>) => void;
  /** 引擎工厂；缺省惰性 fork engine-child。测试注入 FakeEngine。 */
  createEngine?: () => EngineLike;
}

type Args = Record<string, unknown>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function errMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function normHandle(s: string): string {
  return s.trim().toLowerCase().replace(/^0x/, '');
}

/** 配置数值归一化：非数字/NaN/Infinity 用默认值，其余四舍五入并钳到 [min, max]。 */
function normInt(v: unknown, def: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def;
  return Math.min(max, Math.max(min, Math.round(v)));
}

const BUTTON_ZH: Record<Button, string> = { left: '左键', right: '右键', middle: '中键' };
const CLICK_ZH: Record<number, string> = { 1: '单击', 2: '双击', 3: '三击' };

async function defaultEngine(): Promise<EngineLike> {
  const mod = await import('./engine-client.ts');
  return new mod.EngineClient();
}

export class VirtualScreenWorld {
  readonly id = VS_ID;
  private readonly cfg: VsConfigSection;
  private readonly opts: VirtualScreenWorldOptions;
  private engine: EngineLike | null = null;
  /** 最近一次枚举到的显示器（原始顺序与内容），供 envPromptVars 与坐标换算使用。 */
  private displaysCache: RawDisplay[] | null = null;
  /** 最近一张 display_capture 的坐标系。 */
  private view: ShotView | null = null;
  /** 最近一次后台 PostMessage 成功投递到的窗口句柄（供 display_type / display_key 省略 window 时使用）。 */
  private lastWindow: string | null = null;

  constructor(opts: VirtualScreenWorldOptions) {
    this.opts = opts;
    this.cfg = opts.cfg;
  }

  /* ------------------------------------------------------------------ */
  /* 生命周期与 WebUI                                                    */
  /* ------------------------------------------------------------------ */

  /** 不启动引擎、不抛错；失败留给工具回执。 */
  async start(_host: WorldHost): Promise<void> {
    // 引擎按需惰性启动（首次需要引擎的工具调用）。
  }

  /** 只关闭已存在的引擎，不创建新引擎。 */
  async stop(): Promise<void> {
    const engine = this.engine;
    this.engine = null;
    this.view = null;
    this.lastWindow = null;
    if (engine) {
      try {
        await engine.close();
      } catch {
        // stop 必须尽快完成；关闭失败不抛给宿主
      }
    }
  }

  /** 只报值，永不抛错；前缀文案来自 ENV_PROMPT.md。 */
  envPromptVars(): Record<string, string> {
    let mode: string = 'background';
    let target: string = '自动';
    let displays = '未知';
    try {
      const m = this.cfg?.inputMode;
      mode = m === 'off' || m === 'foreground' || m === 'background' ? m : 'background';
      const t = this.cfg?.targetDisplay;
      const rawTarget = typeof t === 'string' && t.trim() ? t.trim() : '自动';
      target = rawTarget;
      displays = this.displaysCache ? String(this.displaysCache.length) : '未知';
      // 有显示器缓存时把 target 富化为「编号 + 设备 id + 物理尺寸」（sync，不发起引擎请求）
      if (this.displaysCache) {
        const resolved = resolveTargetDisplay(orderedDisplays(this.displaysCache), typeof t === 'string' ? t : '');
        if (resolved.ok) {
          const d = resolved.display;
          const desc = `编号 ${d.index}（${d.id} ${d.width}x${d.height}）`;
          target = rawTarget === '自动' ? desc : `${rawTarget} → ${desc}`;
        }
      }
    } catch {
      // 返回兜底值
    }
    return {
      'virtual-screen.mode': mode,
      'virtual-screen.target': target,
      'virtual-screen.displays': displays,
    };
  }

  webUi(): WorldWebUiDecl {
    return {
      config: [VS_CONFIG_GROUP],
      promptDocs: [
        {
          key: `worlds.${VS_ID}.envPrompt`,
          title: '虚拟屏幕 · 环境提示词',
          description: '目标显示器截图与输入工具的坐标基准、两种输入模式的局限、让位与安全边界。',
          path: ENV_PROMPT_FILE,
          role: 'envPrompt',
          vars: [
            {
              name: 'virtual-screen.mode',
              description: '当前输入模式：background（PostMessage 定向窗口）/ foreground（SendInput，移动真实光标并抢焦点，带让位）/ off（只读）',
            },
            {
              name: 'virtual-screen.target',
              description:
                '配置的目标显示器；无显示器缓存时为配置串或「自动」（优先非主屏），枚举过显示器后富化为「编号（设备 id 宽x高）」解析结果',
            },
            { name: 'virtual-screen.displays', description: '最近一次枚举到的显示器数量，尚未枚举时为「未知」' },
          ],
        },
      ],
    };
  }

  /* ------------------------------------------------------------------ */
  /* 工具表与派发                                                        */
  /* ------------------------------------------------------------------ */

  /** 永不抛错：每个 handler 内部 try/catch 转 failed 回执。 */
  tools(): ToolDef[] {
    return VS_TOOL_DECLS.map((decl) => ({
      ...decl,
      handler: async (args: Record<string, unknown>, ctx: ToolCallContext): Promise<ToolOutcome> => {
        const a: Args = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
        try {
          return await this.dispatch(decl.name, a, ctx);
        } catch (err) {
          return { text: `[${decl.name} 失败] ${errMessage(err)}`, failed: true };
        }
      },
    }));
  }

  private async dispatch(name: string, args: Args, ctx: ToolCallContext): Promise<ToolOutcome> {
    switch (name) {
      case 'display_list':
        return this.doList();
      case 'display_select':
        return this.doSelect(args);
      case 'display_capture':
        return this.doCapture(args.display, '', ctx);
      case 'display_windows':
        return this.doWindows(args);
      case 'display_move_window':
        return this.doMoveWindow(args);
      case 'display_launch':
        return this.doLaunch(args, ctx);
      case 'display_click':
        return this.doClick(args);
      case 'display_move':
        return this.doMove(args);
      case 'display_drag':
        return this.doDrag(args, ctx);
      case 'display_scroll':
        return this.doScroll(args);
      case 'display_type':
        return this.doType(args, ctx);
      case 'display_key':
        return this.doKey(args);
      default:
        return { text: `[${name} 没执行] 未知工具。`, failed: true };
    }
  }

  /* ------------------------------------------------------------------ */
  /* 引擎与通用辅助                                                      */
  /* ------------------------------------------------------------------ */

  private async getEngine(): Promise<EngineLike> {
    if (!this.engine) {
      if (this.opts.createEngine) {
        this.engine = this.opts.createEngine();
      } else {
        this.engine = await defaultEngine();
      }
    }
    return this.engine;
  }

  private async req<T = unknown>(r: EngineRequest): Promise<T> {
    const engine = await this.getEngine();
    return engine.request<T>(r);
  }

  private async refreshDisplays(): Promise<IndexedDisplay[]> {
    const res = await this.req<{ displays?: RawDisplay[] }>({ op: 'displays' });
    const list = Array.isArray(res?.displays) ? res.displays : [];
    this.displaysCache = list.map((d) => ({ ...d }));
    return orderedDisplays(list);
  }

  private orderedFromCache(): IndexedDisplay[] {
    return orderedDisplays(this.displaysCache ?? []);
  }

  private mode(): 'background' | 'foreground' | 'off' {
    const m = this.cfg.inputMode;
    return m === 'off' || m === 'foreground' ? m : 'background';
  }

  private yieldCfg(): YieldCfg {
    const c = this.cfg;
    return {
      userIdleMs: normInt(c.userIdleMs, 2000, 0, 30000),
      maxWaitMs: normInt(c.maxYieldWaitMs, 15000, 0, 120000),
    };
  }

  private windowArg(args: Args): string | undefined {
    const w = args.window;
    if (typeof w !== 'string') return undefined;
    const t = w.trim();
    return t ? t : undefined;
  }

  private readonlyFail(tool: string): ToolOutcome {
    return {
      text: `[${tool} 没执行] 当前是只读模式（inputMode=off）：只允许 display_list / display_capture / display_windows / display_select；要允许键鼠操作请把配置 worlds.virtual-screen.inputMode 改成 background 或 foreground。`,
      failed: true,
    };
  }

  private noViewFail(tool: string): ToolOutcome {
    return {
      text: `[${tool} 没执行] 还没有截图：先调用 display_capture 截一张目标显示器；后续所有输入坐标都是那张截图的像素。`,
      failed: true,
    };
  }

  private cancelled(tool: string): ToolOutcome {
    return { text: `[${tool} 已取消] 收到打断信号，未提交本次操作。`, failed: true };
  }

  /** 输入类工具共同闸门：off 只读 → 有最近截图。返回 null 表示放行。 */
  private inputGate(tool: string): ToolOutcome | null {
    if (this.mode() === 'off') return this.readonlyFail(tool);
    if (!this.view) return this.noViewFail(tool);
    return null;
  }

  /** 重新枚举显示器，校验排列签名未变（旧截图坐标仍有效）。 */
  private async ensureLayout(
    tool: string,
  ): Promise<{ ok: true; ordered: IndexedDisplay[] } | { ok: false; out: ToolOutcome }> {
    const view = this.view;
    if (!view) return { ok: false, out: this.noViewFail(tool) };
    let ordered: IndexedDisplay[];
    try {
      ordered = await this.refreshDisplays();
    } catch (err) {
      return { ok: false, out: { text: `[${tool} 失败] 读取显示器排列失败：${errMessage(err)}`, failed: true } };
    }
    const layout = layoutOf(ordered);
    if (layout !== view.layout) {
      return {
        ok: false,
        out: {
          text: `[${tool} 没执行] 显示器排列已变化（当前 layout：${layout || '空'}；最近截图时：${view.layout}），旧截图坐标已失效；请重新调用 display_capture 再操作。`,
          failed: true,
        },
      };
    }
    return { ok: true, ordered };
  }

  /** 校验并换算一组截图像素点；先过闸门（不触引擎），再刷新排列。 */
  private async preparePoints(
    tool: string,
    points: Array<[unknown, unknown]>,
  ): Promise<{ ok: true; pts: Array<{ x: number; y: number }>; ordered: IndexedDisplay[] } | { ok: false; out: ToolOutcome }> {
    const gate = this.inputGate(tool);
    if (gate) return { ok: false, out: gate };
    const view = this.view!;
    const cache = this.orderedFromCache();
    for (const [x, y] of points) {
      const m = shotPointToGlobal(cache, view, x as number, y as number);
      if (!m.ok) return { ok: false, out: { text: `[${tool} 没执行] ${m.reason}`, failed: true } };
    }
    const lay = await this.ensureLayout(tool);
    if (!lay.ok) return { ok: false, out: lay.out };
    const pts: Array<{ x: number; y: number }> = [];
    for (const [x, y] of points) {
      const m = shotPointToGlobal(lay.ordered, view, x as number, y as number);
      if (!m.ok) return { ok: false, out: { text: `[${tool} 没执行] ${m.reason}`, failed: true } };
      pts.push({ x: m.x, y: m.y });
    }
    return { ok: true, pts, ordered: lay.ordered };
  }

  private viewDisplayId(ordered: IndexedDisplay[]): string | undefined {
    if (!this.view) return undefined;
    return ordered.find((d) => d.index === this.view!.display)?.id;
  }

  /** args.display 校验：undefined → null；否则必须是 ≥1 的整数编号。 */
  private readDisplayIndex(
    tool: string,
    v: unknown,
    hint = '',
  ): { ok: true; index: number | null } | { ok: false; out: ToolOutcome } {
    if (v === undefined) return { ok: true, index: null };
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
      return {
        ok: false,
        out: { text: `[${tool} 没执行] display 必须是 ≥1 的整数编号（1 起${hint}）。`, failed: true },
      };
    }
    return { ok: true, index: v };
  }

  /** 按编号或配置解析目标显示器；编号不存在或配置无效时给出 ${tool} 回执。 */
  private pickTarget(
    tool: string,
    ordered: IndexedDisplay[],
    wantIndex: number | null,
  ): { ok: true; target: IndexedDisplay; warning?: string } | { ok: false; out: ToolOutcome } {
    if (wantIndex !== null) {
      const target = ordered.find((d) => d.index === wantIndex);
      if (!target) {
        const avail = ordered.map((d) => `${d.index}=${d.id}`).join('，') || '无';
        return {
          ok: false,
          out: { text: `[${tool} 没执行] 显示器编号 ${wantIndex} 不存在；当前共 ${ordered.length} 块：${avail}。`, failed: true },
        };
      }
      return { ok: true, target };
    }
    const resolved = resolveTargetDisplay(ordered, this.cfg.targetDisplay);
    if (!resolved.ok) return { ok: false, out: { text: `[${tool} 没执行] ${resolved.reason}`, failed: true } };
    return { ok: true, target: resolved.display, ...(resolved.warning !== undefined ? { warning: resolved.warning } : {}) };
  }

  /**
   * 动作后截图：want 由 screenshot 参数或配置 afterAction 决定；没有 view 时不截。
   * 动作本身已成功：动作后截图失败/全黑只追加说明，不把整次回执标 failed（避免模型误以为动作失败而重复执行）。
   */
  private async finishAction(args: Args, doneText: string): Promise<ToolOutcome> {
    const want = typeof args.screenshot === 'boolean' ? args.screenshot : Boolean(this.cfg.screenshot?.afterAction);
    if (!want || !this.view) return { text: doneText };
    const settle = normInt(this.cfg.screenshot?.settleMs, 300, 0, 5000);
    if (settle > 0) await sleep(settle);
    const index = this.view.display;
    try {
      const cap = await this.doCapture(index, '');
      if (cap.failed) {
        return {
          text: `${doneText}\n动作已执行成功；仅动作后截图失败，不代表动作失败，勿重复执行：${cap.text}`,
          ...(cap.blobs ? { blobs: cap.blobs } : {}),
        };
      }
      return {
        text: `${doneText}\n${cap.text}`,
        ...(cap.blobs ? { blobs: cap.blobs } : {}),
      };
    } catch (err) {
      return { text: `${doneText}\n动作已执行成功；仅动作后截图失败，不代表动作失败，勿重复执行：${errMessage(err)}` };
    }
  }

  private async finishPost(tool: string, args: Args, res: PostReply | undefined, doneText: string): Promise<ToolOutcome> {
    if (!res || res.ok !== true) {
      const reason = res?.reason ? `（${res.reason}）` : '';
      return {
        text: `[${tool} 执行失败] 后台投递失败${reason}：窗口无响应/落点无窗口。background 只是把 PostMessage 放进目标窗口的消息队列，不代表应用会响应，且对 Electron/Chromium 渲染窗口、提权窗口(UIPI)、游戏等常无效；请确认目标窗口在目标屏上，或把 worlds.virtual-screen.inputMode=foreground 后重试（会移动真实光标并抢焦点，带让位），或告知用户手动操作。`,
        failed: true,
      };
    }
    if (res.postedTo) this.lastWindow = res.postedTo;
    return this.finishAction(args, doneText);
  }

  private async finishSend(tool: string, args: Args, res: SendReply | undefined, doneText: string): Promise<ToolOutcome> {
    if (!res) return { text: `[${tool} 执行失败] 引擎返回了空的输入结果。`, failed: true };
    if (res.yielded) {
      const waited = Number.isFinite(res.waitedMs) ? Math.max(0, Math.round(res.waitedMs / 1000)) : 0;
      return {
        text: `[${tool} 没执行] 用户正在操作电脑，本次未执行（yielded）；等了约 ${waited} 秒。foreground 模式会移动真实光标并抢焦点，所以用户不空闲时不注入；请稍后再试，或改用 inputMode=background，或告知用户手动操作。`,
        failed: true,
      };
    }
    if (res.ok === false) {
      const typedNote = typeof res.typed === 'number' && res.typed > 0 ? `（已输入 ${res.typed} 个字符）` : '';
      return {
        text: `[${tool} 执行失败] ${res.reason ?? '注入被拒绝或失败（前台窗口权限可能更高，或前台窗口不在预期位置）'}${typedNote}`,
        failed: true,
      };
    }
    const waited = res.waitedMs >= 300 ? `先等用户停手 ${(res.waitedMs / 1000).toFixed(1)} 秒；` : '';
    return this.finishAction(args, `${waited}${doneText}`);
  }

  /* ------------------------------------------------------------------ */
  /* display_list / display_select / display_capture / display_windows  */
  /* ------------------------------------------------------------------ */

  private async doList(): Promise<ToolOutcome> {
    let ordered: IndexedDisplay[];
    try {
      ordered = await this.refreshDisplays();
    } catch (err) {
      return { text: `[display_list 失败] 读取显示器列表失败：${errMessage(err)}`, failed: true };
    }
    if (!ordered.length) {
      return {
        text: 'display_list：没有检测到任何显示器。请检查虚拟显示驱动（IddCx，如 VirtualDrivers/Virtual-Display-Driver）或副屏连接后重试。',
        failed: true,
      };
    }
    const layout = layoutOf(ordered);
    const targetRes = resolveTargetDisplay(ordered, this.cfg.targetDisplay);
    const targetIndex = targetRes.ok ? targetRes.display.index : null;
    const lines: string[] = [];
    lines.push(`显示器列表：共 ${ordered.length} 块（编号 1 起，按 x 再按 y 从左到右从上到下；尺寸与位置为物理像素）。`);
    for (const d of ordered) {
      const mark = d.index === targetIndex ? ' ← 目标' : '';
      lines.push(`- [${d.index}] ${d.id}${d.primary ? ' 主屏' : ''} ${d.width}x${d.height} 位置 (${d.x},${d.y})${mark}`);
    }
    lines.push(`layout: ${layout}`);
    if (targetRes.ok) {
      const t = targetRes.display;
      lines.push(`当前目标：显示器 ${t.index}（${t.id}），物理 ${t.width}x${t.height}，位于 (${t.x},${t.y})。`);
      if (targetRes.warning) lines.push(`警告：${targetRes.warning}`);
    } else {
      lines.push(`当前目标配置无效（targetDisplay=${JSON.stringify(this.cfg.targetDisplay)}）：${targetRes.reason}`);
    }
    if (ordered.length === 1) {
      lines.push('只有 1 块显示器：如需独立屏请先安装虚拟显示驱动或接副屏；当前目标会落在主屏，可能干扰用户');
    }
    lines.push('下一步：display_capture 截图（后续输入坐标=这张截图的像素）；display_windows 查看窗口；display_select 切换目标屏。');
    return { text: lines.join('\n') };
  }

  private async doSelect(args: Args): Promise<ToolOutcome> {
    const n = args.display;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
      return {
        text: `[display_select 没执行] display 必须是 ≥1 的整数编号（1 起，先用 display_list 查看）；收到 ${JSON.stringify(n) ?? String(n)}。`,
        failed: true,
      };
    }
    let ordered: IndexedDisplay[];
    try {
      ordered = await this.refreshDisplays();
    } catch (err) {
      return { text: `[display_select 失败] 读取显示器列表失败：${errMessage(err)}`, failed: true };
    }
    const hit = ordered.find((d) => d.index === n);
    if (!hit) {
      const avail = ordered.map((d) => `${d.index}=${d.id}`).join('，') || '无';
      return { text: `[display_select 没执行] 显示器编号 ${n} 不存在；当前共 ${ordered.length} 块：${avail}。`, failed: true };
    }
    const patch: DeepPartial<VsConfigSection> = { targetDisplay: hit.id };
    if (this.opts.persist) this.opts.persist(patch);
    else this.cfg.targetDisplay = hit.id;
    const warn = hit.primary
      ? ordered.length === 1
        ? '警告：只有 1 块显示器，目标落在主屏，可能干扰用户。'
        : `警告：目标是主屏（${hit.id}），可能干扰用户。`
      : '';
    return {
      text: `[display_select] 已把目标显示器切到 ${hit.index}（${hit.id}${hit.primary ? '，主屏' : ''}，物理 ${hit.width}x${hit.height}，位于 (${hit.x},${hit.y})），并写入配置 worlds.virtual-screen.targetDisplay。${warn} 之前截的图仍按原屏坐标换算；切换后请重新 display_capture。`,
    };
  }

  private async doCapture(displayArg: unknown, lead: string, ctx?: ToolCallContext): Promise<ToolOutcome> {
    const want = this.readDisplayIndex('display_capture', displayArg, '，先用 display_list 查看可用显示器');
    if (!want.ok) return want.out;
    const wantIndex = want.index;
    if (ctx?.signal?.aborted) return this.cancelled('display_capture');
    let ordered: IndexedDisplay[];
    try {
      ordered = await this.refreshDisplays();
    } catch (err) {
      return { text: `[display_capture 失败] 读取显示器列表失败：${errMessage(err)}`, failed: true };
    }
    const picked = this.pickTarget('display_capture', ordered, wantIndex);
    if (!picked.ok) return picked.out;
    const target = picked.target;
    const warning = picked.warning;
    if (ctx?.signal?.aborted) return this.cancelled('display_capture');
    const shotCfg = this.cfg.screenshot;
    const maxWidth = normInt(shotCfg?.maxWidth, 1280, 320, 3840);
    const maxHeight = normInt(shotCfg?.maxHeight, 800, 240, 2160);
    const quality = normInt(shotCfg?.quality, 75, 30, 95);
    let res: CaptureResult;
    try {
      res = await this.req<CaptureResult>({
        op: 'capture',
        displayId: target.id,
        maxWidth,
        maxHeight,
        quality,
      });
    } catch (err) {
      return { text: `[display_capture 失败] 截图请求失败：${errMessage(err)}`, failed: true };
    }
    if (!res || !(res.jpeg instanceof Uint8Array) || !Array.isArray(res.displays)) {
      return { text: '[display_capture 失败] 引擎返回了无法识别的截图结果（缺少 jpeg 或显示器列表）。', failed: true };
    }
    const width = typeof res.width === 'number' && Number.isFinite(res.width) && res.width > 0 ? Math.floor(res.width) : 0;
    const height = typeof res.height === 'number' && Number.isFinite(res.height) && res.height > 0 ? Math.floor(res.height) : 0;
    const scale = typeof res.scale === 'number' && Number.isFinite(res.scale) && res.scale > 0 ? res.scale : 0;
    if (!width || !height || !scale) {
      return { text: `[display_capture 失败] 引擎返回了无效的截图尺寸（width=${String(res.width)}, height=${String(res.height)}, scale=${String(res.scale)}）。`, failed: true };
    }
    // 用截图回执里的最新显示器列表刷新缓存与编号
    this.displaysCache = res.displays.map((d) => ({ ...d }));
    const fresh = orderedDisplays(res.displays);
    const layout = layoutOf(fresh);
    const base = fresh.find((d) => d.id === target!.id) ?? target!;
    const disp: IndexedDisplay = res.display && res.display.id === base.id ? { ...base, ...res.display, index: base.index } : base;

    const blob = {
      bytes: res.jpeg,
      mime: 'image/jpeg',
      name: `display-${disp.index}.jpg`,
      fallbackText: `显示器 ${disp.index}（${width}x${height}）的截图（物理 ${disp.width} x ${disp.height}）`,
    };
    const targetText = this.describeTarget(fresh);
    if (res.allBlack) {
      // 全黑不算成功截图：不建立坐标基准（this.view 保持不变），后续输入仍要求先重新 capture
      const blackLines = [
        `${lead}已截取显示器 ${disp.index}（${disp.id}${disp.primary ? '，主屏' : ''}，物理 ${disp.width}x${disp.height}，位于 (${disp.x},${disp.y})）；`,
        `截图尺寸 ${width}x${height}（scale=${scale}），layout: ${layout}；`,
        `目标显示器：${targetText}。`,
        '截图为全黑：可能锁屏/UAC/受保护内容/显示器配置问题；本次截图未建立坐标基准（截图为全黑，不能算成功截图）；请重新 display_capture。确认目标显示器亮屏、虚拟显示驱动与排列正常，或让用户查看目标屏。',
      ];
      if (warning) blackLines.push(`警告：${warning}`);
      return { text: blackLines.join('\n'), blobs: [blob], failed: true };
    }
    // 只有成功（非全黑）的截图才建立坐标基准
    this.view = { display: disp.index, layout, width, height, scale };
    const lines = [
      `${lead}已截取显示器 ${disp.index}（${disp.id}${disp.primary ? '，主屏' : ''}，物理 ${disp.width}x${disp.height}，位于 (${disp.x},${disp.y})）；`,
      `截图尺寸 ${width}x${height}（scale=${scale}），layout: ${layout}；`,
      '后续输入坐标（x, y）一律是这张截图的像素：显示器局部物理坐标 = floor(截图像素 ÷ scale)，再加显示器原点；',
      `目标显示器：${targetText}。`,
    ];
    if (warning) lines.push(`警告：${warning}`);
    return { text: lines.join('\n'), blobs: [blob] };
  }

  private describeTarget(ordered: IndexedDisplay[]): string {
    const resolved = resolveTargetDisplay(ordered, this.cfg.targetDisplay);
    if (!resolved.ok) return `无效（${resolved.reason}）`;
    const d = resolved.display;
    return `编号 ${d.index}（${d.id}）`;
  }

  private async doWindows(args: Args): Promise<ToolOutcome> {
    const want = this.readDisplayIndex('display_windows', args.display);
    if (!want.ok) return want.out;
    let res: { displays?: RawDisplay[]; windows?: RawWindow[] };
    try {
      res = await this.req<{ displays?: RawDisplay[]; windows?: RawWindow[] }>({ op: 'windows' });
    } catch (err) {
      return { text: `[display_windows 失败] 读取窗口列表失败：${errMessage(err)}`, failed: true };
    }
    const displays = Array.isArray(res?.displays) ? res.displays : [];
    const windows = Array.isArray(res?.windows) ? res.windows : [];
    this.displaysCache = displays.map((d) => ({ ...d }));
    const ordered = orderedDisplays(displays);
    const picked = this.pickTarget('display_windows', ordered, want.index);
    if (!picked.ok) return picked.out;
    const target = picked.target;
    const layoutNow = layoutOf(ordered);
    const viewOk = !!this.view && this.view.display === target.index && this.view.layout === layoutNow;
    const list = windows
      .filter((w) => w && w.rect && windowOnDisplay(w.rect, target!))
      .map((w) => {
        const entry: Record<string, unknown> = {
          handle: w.handle,
          title: w.title,
          pid: w.pid,
          rect: rectToLocal(w.rect, target!),
          ...(viewOk ? { rectShot: rectToShot(w.rect, target!, this.view!) } : {}),
          minimized: w.minimized,
          foreground: w.foreground,
          display: target!.index,
        };
        return entry;
      });
    return { text: JSON.stringify(list) };
  }

  /* ------------------------------------------------------------------ */
  /* display_move_window / display_launch                                */
  /* ------------------------------------------------------------------ */

  private async doMoveWindow(args: Args): Promise<ToolOutcome> {
    const keyRaw = args.window;
    if (typeof keyRaw !== 'string' || !keyRaw.trim()) {
      return { text: '[display_move_window 没执行] window 必须是非空字符串：display_windows 给出的十六进制句柄，或标题里的一段文字。', failed: true };
    }
    const key = keyRaw.trim();
    const parseOptInt = (v: unknown, min: number, max: number, name: string): { ok: true; value?: number } | { ok: false; error: string } => {
      if (v === undefined || v === null) return { ok: true };
      if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
        return { ok: false, error: `${name} 必须是 ${min}..${max} 的整数（目标显示器物理像素、相对该显示器左上角）；收到 ${JSON.stringify(v) ?? String(v)}` };
      }
      return { ok: true, value: v };
    };
    const lx = parseOptInt(args.x, 0, 100000, 'x');
    if (!lx.ok) return { text: `[display_move_window 没执行] ${lx.error}。`, failed: true };
    const ly = parseOptInt(args.y, 0, 100000, 'y');
    if (!ly.ok) return { text: `[display_move_window 没执行] ${ly.error}。`, failed: true };
    const lw = parseOptInt(args.width, 1, 100000, 'width');
    if (!lw.ok) return { text: `[display_move_window 没执行] ${lw.error}。`, failed: true };
    const lh = parseOptInt(args.height, 1, 100000, 'height');
    if (!lh.ok) return { text: `[display_move_window 没执行] ${lh.error}。`, failed: true };
    if (args.maximize !== undefined && typeof args.maximize !== 'boolean') {
      return { text: '[display_move_window 没执行] maximize 必须是布尔值。', failed: true };
    }
    const maximize = args.maximize === true;
    const want = this.readDisplayIndex('display_move_window', args.display);
    if (!want.ok) return want.out;

    let res: { displays?: RawDisplay[]; windows?: RawWindow[] };
    try {
      res = await this.req<{ displays?: RawDisplay[]; windows?: RawWindow[] }>({ op: 'windows' });
    } catch (err) {
      return { text: `[display_move_window 失败] 读取窗口与显示器列表失败：${errMessage(err)}`, failed: true };
    }
    const displays = Array.isArray(res?.displays) ? res.displays : [];
    const windows = Array.isArray(res?.windows) ? res.windows : [];
    this.displaysCache = displays.map((d) => ({ ...d }));
    const ordered = orderedDisplays(displays);
    const picked = this.pickTarget('display_move_window', ordered, want.index);
    if (!picked.ok) return picked.out;
    const target = picked.target;

    const wantHandle = normHandle(key);
    const byHandle = windows.filter((w) => normHandle(String(w.handle ?? '')) === wantHandle);
    let hit: RawWindow | undefined;
    if (byHandle.length >= 1) {
      hit = byHandle[0];
    } else {
      const lower = key.toLowerCase();
      const byTitle = windows.filter((w) => typeof w.title === 'string' && w.title.toLowerCase().includes(lower));
      if (byTitle.length > 1) {
        const cands = byTitle.map((w) => `${w.handle}（${w.title}）`).join('、');
        return {
          text: `[display_move_window 没执行] 有多个窗口的标题匹配「${key}」：${cands}；请改用 display_windows 给出的十六进制句柄作为 window。`,
          failed: true,
        };
      }
      hit = byTitle[0];
    }
    if (!hit) {
      return {
        text: `[display_move_window 没执行] 没有找到句柄或标题匹配「${key}」的可见顶层窗口；先调用 display_windows 查看窗口并原样复制句柄。`,
        failed: true,
      };
    }

    const xOff = lx.value ?? 0;
    const yOff = ly.value ?? 0;
    const gx = target.x + xOff;
    const gy = target.y + yOff;
    let request: EngineRequest;
    if (maximize) {
      request = { op: 'move-window', handle: hit.handle, x: target.x, y: target.y, width: target.width, height: target.height, maximize: true };
    } else {
      request = {
        op: 'move-window',
        handle: hit.handle,
        x: gx,
        y: gy,
        ...(lw.value !== undefined ? { width: lw.value } : {}),
        ...(lh.value !== undefined ? { height: lh.value } : {}),
      };
    }
    let reply: { rect?: { x: number; y: number; width: number; height: number } };
    try {
      reply = await this.req<{ rect?: { x: number; y: number; width: number; height: number } }>(request);
    } catch (err) {
      return { text: `[display_move_window 失败] 移动窗口 ${hit.handle} 失败：${errMessage(err)}`, failed: true };
    }
    const r = reply?.rect;
    const rectText = r ? `新矩形 x=${r.x} y=${r.y} ${r.width}x${r.height}（屏幕物理像素）` : '已提交移动';
    const done = maximize
      ? `已把窗口 ${hit.handle}（「${hit.title}」）铺到显示器 ${target.index}（${target.id}）的工作区（SetWindowPos，SWP_NOACTIVATE 不激活）；${rectText}。`
      : `已把窗口 ${hit.handle}（「${hit.title}」）移到显示器 ${target.index}（${target.id}）的相对坐标 (${xOff}, ${yOff}) → 屏幕物理 (${gx}, ${gy})（SetWindowPos，SWP_NOACTIVATE 不激活）；${rectText}。`;
    return this.finishAction(args, done);
  }

  private async doLaunch(args: Args, ctx: ToolCallContext): Promise<ToolOutcome> {
    const rawPath = args.path;
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      return { text: '[display_launch 没执行] path 必须是非空字符串：可执行文件的绝对路径（如 C:\\Program Files\\App\\app.exe）。', failed: true };
    }
    const path = rawPath.trim();
    if (!isAbsolute(path)) {
      return {
        text: `[display_launch 没执行] path 必须是绝对路径；相对路径「${path}」会被拒绝（不查 PATH、不经 shell）。`,
        failed: true,
      };
    }
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(path);
    } catch {
      return { text: `[display_launch 没执行] 路径不存在或无法访问：${path}`, failed: true };
    }
    if (!st.isFile()) {
      return { text: `[display_launch 没执行] 路径不是常规文件（是目录或特殊文件）：${path}`, failed: true };
    }
    let argList: string[] = [];
    if (args.args !== undefined) {
      if (!Array.isArray(args.args) || !args.args.every((a) => typeof a === 'string')) {
        return { text: '[display_launch 没执行] args 必须是字符串数组（逐项原样传给程序，不经 shell 拼接）。', failed: true };
      }
      argList = args.args as string[];
      if (argList.length > 64) return { text: '[display_launch 没执行] args 过多（最多 64 项）。', failed: true };
    }
    let waitMs = 3000;
    if (args.waitMs !== undefined) {
      if (typeof args.waitMs !== 'number' || !Number.isInteger(args.waitMs) || args.waitMs < 0 || args.waitMs > 10000) {
        return { text: '[display_launch 没执行] waitMs 必须是 0..10000 的整数（毫秒）。', failed: true };
      }
      waitMs = args.waitMs;
    }
    const want = this.readDisplayIndex('display_launch', args.display);
    if (!want.ok) return want.out;
    if (ctx?.signal?.aborted) return this.cancelled('display_launch');

    let ordered: IndexedDisplay[];
    try {
      ordered = await this.refreshDisplays();
    } catch (err) {
      return { text: `[display_launch 失败] 读取显示器列表失败：${errMessage(err)}`, failed: true };
    }
    const picked = this.pickTarget('display_launch', ordered, want.index);
    if (!picked.ok) return picked.out;
    const target = picked.target;
    if (ctx?.signal?.aborted) return this.cancelled('display_launch');

    // 校验全部通过后才 spawn：无 shell、args 为数组、不自动提权（继承当前令牌）
    let child: ChildProcess;
    try {
      child = spawn(path, argList, { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
    } catch (err) {
      return { text: `[display_launch 失败] 启动进程失败：${errMessage(err)}`, failed: true };
    }
    const started = await new Promise<{ ok: true; pid: number } | { ok: false; error: string }>((resolve) => {
      let settled = false;
      const finish = (r: { ok: true; pid: number } | { ok: false; error: string }): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(r);
      };
      const timer = setTimeout(() => finish({ ok: true, pid: child.pid ?? 0 }), 5000);
      child.once('spawn', () => finish({ ok: true, pid: child.pid ?? 0 }));
      child.once('error', (e: NodeJS.ErrnoException) => finish({ ok: false, error: `${e.code ?? 'ERROR'}: ${e.message}` }));
    });
    if (!started.ok || !started.pid) {
      return { text: `[display_launch 失败] 启动 ${path} 失败：${started.ok ? '未取得进程 pid' : started.error}`, failed: true };
    }
    const pid = started.pid;
    try {
      child.unref();
    } catch {
      // 忽略
    }
    child.on('error', () => {
      // 启动后的错误不再属于本次调用
    });

    const deadline = Date.now() + waitMs;
    let found: RawWindow | undefined;
    let currentTarget = target;
    for (;;) {
      if (ctx?.signal?.aborted) {
        return {
          text: `[display_launch 已取消] 已启动 ${path}（pid ${pid}），但等待主窗口时收到打断信号；该进程仍在运行，World stop 后也不会被结束。`,
          failed: true,
        };
      }
      try {
        const wr = await this.req<{ displays?: RawDisplay[]; windows?: RawWindow[] }>({ op: 'windows' });
        const displaysNow = Array.isArray(wr?.displays) ? wr.displays : [];
        this.displaysCache = displaysNow.map((d) => ({ ...d }));
        const targetNow = orderedDisplays(displaysNow).find((d) => d.id === currentTarget.id);
        if (targetNow) currentTarget = targetNow;
        found = (Array.isArray(wr?.windows) ? wr.windows : []).find((w) => w.pid === pid);
      } catch {
        // 轮询失败继续等
      }
      if (found) break;
      const left = deadline - Date.now();
      if (left <= 0) break;
      await sleep(Math.min(250, left));
    }

    if (!found) {
      return {
        text: `已启动 ${path}（pid ${pid}，无 shell、未提权），但在 ${waitMs}ms 内没有在可见顶层窗口里找到该进程的主窗口，因此没有移动任何窗口。它可能仍在启动、窗口只出现在主屏、或没有顶层窗口；稍后可调用 display_windows 查看。该进程在 World stop 后仍会继续运行，需要时请用户自行关闭。`,
        failed: true,
      };
    }
    let moveText: string;
    try {
      const rep = await this.req<{ rect?: { x: number; y: number; width: number; height: number } }>({
        op: 'move-window',
        handle: found.handle,
        x: currentTarget.x,
        y: currentTarget.y,
      });
      const r = rep?.rect;
      moveText = `找到它的窗口 ${found.handle}（「${found.title}」）并移到显示器 ${currentTarget.index}（${currentTarget.id}）左上角 (${currentTarget.x}, ${currentTarget.y})${r ? `，新矩形 x=${r.x} y=${r.y} ${r.width}x${r.height}` : ''}（SetWindowPos，SWP_NOACTIVATE 不激活）。`;
    } catch (err) {
      moveText = `找到它的窗口 ${found.handle}（「${found.title}」），但移动失败：${errMessage(err)}`;
    }
    const done = `已启动 ${path}（pid ${pid}，无 shell、未提权）。${moveText} 该进程在 World stop 后仍会继续运行，需要时请用户自行关闭。`;
    return this.finishAction(args, done);
  }

  /* ------------------------------------------------------------------ */
  /* 输入类工具：display_click / move / drag / scroll / type / key       */
  /* ------------------------------------------------------------------ */

  private async doClick(args: Args): Promise<ToolOutcome> {
    if (args.clicks !== undefined && args.clicks !== 1 && args.clicks !== 2 && args.clicks !== 3) {
      return {
        text: `[display_click 没执行] clicks 必须是 1、2 或 3 的整数（1 单击、2 双击、3 三击）；收到 ${JSON.stringify(args.clicks) ?? String(args.clicks)}。`,
        failed: true,
      };
    }
    const prep = await this.preparePoints('display_click', [[args.x, args.y]]);
    if (!prep.ok) return prep.out;
    const p = prep.pts[0];
    const button: Button = args.button === 'right' || args.button === 'middle' ? args.button : 'left';
    const clicks = args.clicks === 2 || args.clicks === 3 ? args.clicks : 1;
    const handle = this.windowArg(args);
    const how = `${BUTTON_ZH[button]}${CLICK_ZH[clicks]}`;
    if (this.mode() === 'background') {
      let res: PostReply;
      try {
        res = await this.req<PostReply>({
          op: 'post-click',
          screenX: p.x,
          screenY: p.y,
          button,
          clicks,
          ...(handle ? { handle } : {}),
        });
      } catch (err) {
        return { text: `[display_click 失败] ${errMessage(err)}`, failed: true };
      }
      const targetText = res?.postedTo
        ? `窗口 ${res.postedTo}`
        : handle
          ? `窗口 ${handle}`
          : `屏幕物理 (${p.x}, ${p.y}) 落点所在窗口`;
      return this.finishPost(
        'display_click',
        args,
        res,
        `已在截图坐标 (${args.x}, ${args.y}) → 屏幕物理 (${p.x}, ${p.y}) 向${targetText}后台投递${how}（background：PostMessage，不移动真实光标、不抢焦点；消息投递≠应用响应，请用截图复核）。`,
      );
    }
    let res: SendReply;
    try {
      res = await this.req<SendReply>({
        op: 'send-click',
        screenX: p.x,
        screenY: p.y,
        button,
        clicks,
        yield: this.yieldCfg(),
      });
    } catch (err) {
      return { text: `[display_click 失败] ${errMessage(err)}`, failed: true };
    }
    return this.finishSend(
      'display_click',
      args,
      res,
      `已在截图坐标 (${args.x}, ${args.y}) → 屏幕物理 (${p.x}, ${p.y}) 前台${how}（foreground：SendInput，会移动真实光标并抢焦点，已过让位）。`,
    );
  }

  private async doMove(args: Args): Promise<ToolOutcome> {
    const prep = await this.preparePoints('display_move', [[args.x, args.y]]);
    if (!prep.ok) return prep.out;
    const p = prep.pts[0];
    const handle = this.windowArg(args);
    if (this.mode() === 'background') {
      let res: PostReply;
      try {
        res = await this.req<PostReply>({ op: 'post-move', screenX: p.x, screenY: p.y, ...(handle ? { handle } : {}) });
      } catch (err) {
        return { text: `[display_move 失败] ${errMessage(err)}`, failed: true };
      }
      return this.finishPost(
        'display_move',
        args,
        res,
        `已向${res?.postedTo ? `窗口 ${res.postedTo}` : handle ? `窗口 ${handle}` : `屏幕物理 (${p.x}, ${p.y}) 落点所在窗口`}后台投递鼠标移到截图坐标 (${args.x}, ${args.y}) → 屏幕物理 (${p.x}, ${p.y})（background：PostMessage，不移动真实光标、不抢焦点；消息投递≠应用响应）。`,
      );
    }
    let res: SendReply;
    try {
      res = await this.req<SendReply>({ op: 'send-move', screenX: p.x, screenY: p.y, yield: this.yieldCfg() });
    } catch (err) {
      return { text: `[display_move 失败] ${errMessage(err)}`, failed: true };
    }
    return this.finishSend(
      'display_move',
      args,
      res,
      `已把真实光标移到截图坐标 (${args.x}, ${args.y}) → 屏幕物理 (${p.x}, ${p.y})（foreground：SendInput，会移动真实光标并抢焦点）。`,
    );
  }

  private async doDrag(args: Args, ctx: ToolCallContext): Promise<ToolOutcome> {
    if (ctx?.signal?.aborted) return this.cancelled('display_drag');
    const gate = this.inputGate('display_drag');
    if (gate) return gate;
    const from = Array.isArray(args.from) && args.from.length === 2 ? args.from : null;
    const to = Array.isArray(args.to) && args.to.length === 2 ? args.to : null;
    if (!from || !to) {
      return {
        text: '[display_drag 没执行] from 和 to 都必须是由两个整数组成的数组 [x, y]（最近一张 display_capture 截图的像素）。',
        failed: true,
      };
    }
    const prep = await this.preparePoints('display_drag', [
      [from[0], from[1]],
      [to[0], to[1]],
    ]);
    if (!prep.ok) return prep.out;
    if (ctx?.signal?.aborted) return this.cancelled('display_drag');
    const a = prep.pts[0];
    const b = prep.pts[1];
    const handle = this.windowArg(args);
    if (this.mode() === 'background') {
      let res: PostReply;
      try {
        res = await this.req<PostReply>({
          op: 'post-drag',
          fromX: a.x,
          fromY: a.y,
          toX: b.x,
          toY: b.y,
          ...(handle ? { handle } : {}),
        });
      } catch (err) {
        return { text: `[display_drag 失败] ${errMessage(err)}`, failed: true };
      }
      return this.finishPost(
        'display_drag',
        args,
        res,
        `已向${res?.postedTo ? `窗口 ${res.postedTo}` : handle ? `窗口 ${handle}` : `屏幕物理 (${a.x}, ${a.y}) 落点所在窗口`}后台投递左键拖动：截图 (${from[0]}, ${from[1]}) → (${to[0]}, ${to[1]})，屏幕物理 (${a.x}, ${a.y}) → (${b.x}, ${b.y})（background：PostMessage 带 MK_LBUTTON，不移动真实光标、不抢焦点；消息投递≠应用响应）。`,
      );
    }
    let res: SendReply;
    try {
      res = await this.req<SendReply>({
        op: 'send-drag',
        fromX: a.x,
        fromY: a.y,
        toX: b.x,
        toY: b.y,
        yield: this.yieldCfg(),
      });
    } catch (err) {
      return { text: `[display_drag 失败] ${errMessage(err)}`, failed: true };
    }
    return this.finishSend(
      'display_drag',
      args,
      res,
      `已在屏幕物理 (${a.x}, ${a.y}) → (${b.x}, ${b.y}) 用真实光标左键拖动（foreground：SendInput，会移动真实光标并抢焦点，已过让位）。`,
    );
  }

  private async doScroll(args: Args): Promise<ToolOutcome> {
    const gate = this.inputGate('display_scroll');
    if (gate) return gate;
    const amount = (v: unknown): number | null => {
      if (v === undefined || v === null) return 0;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < -30 || v > 30) return null;
      return v;
    };
    const down = amount(args.down);
    const right = amount(args.right);
    if (down === null || right === null) {
      return { text: '[display_scroll 没执行] down 和 right 必须是 -30..30 的整数（滚轮格数，正负表示方向）。', failed: true };
    }
    if (down === 0 && right === 0) {
      return { text: '[display_scroll 没执行] down 和 right 不能都为 0：至少给一个 -30..30 的非 0 整数。', failed: true };
    }
    const prep = await this.preparePoints('display_scroll', [[args.x, args.y]]);
    if (!prep.ok) return prep.out;
    const p = prep.pts[0];
    const handle = this.windowArg(args);
    const parts = [down ? `${down > 0 ? '向下' : '向上'} ${Math.abs(down)} 格` : '', right ? `${right > 0 ? '向右' : '向左'} ${Math.abs(right)} 格` : '']
      .filter(Boolean)
      .join('、');
    if (this.mode() === 'background') {
      let res: PostReply;
      try {
        res = await this.req<PostReply>({ op: 'post-scroll', screenX: p.x, screenY: p.y, down, right, ...(handle ? { handle } : {}) });
      } catch (err) {
        return { text: `[display_scroll 失败] ${errMessage(err)}`, failed: true };
      }
      return this.finishPost(
        'display_scroll',
        args,
        res,
        `已向${res?.postedTo ? `窗口 ${res.postedTo}` : handle ? `窗口 ${handle}` : `屏幕物理 (${p.x}, ${p.y}) 落点所在窗口`}后台投递滚轮滚动（${parts}）于截图坐标 (${args.x}, ${args.y}) → 屏幕物理 (${p.x}, ${p.y})（background：PostMessage WM_MOUSEWHEEL/WM_MOUSEHWHEEL，不移动真实光标、不抢焦点；消息投递≠应用响应）。`,
      );
    }
    let res: SendReply;
    try {
      res = await this.req<SendReply>({ op: 'send-scroll', screenX: p.x, screenY: p.y, down, right, yield: this.yieldCfg() });
    } catch (err) {
      return { text: `[display_scroll 失败] ${errMessage(err)}`, failed: true };
    }
    return this.finishSend(
      'display_scroll',
      args,
      res,
      `已在截图坐标 (${args.x}, ${args.y}) → 屏幕物理 (${p.x}, ${p.y}) 用真实光标滚动滚轮（${parts}）（foreground：SendInput，会移动真实光标并抢焦点，已过让位）。`,
    );
  }

  /** doType / doKey 共同前导：取 mode + 选目标窗口句柄 + 校验窗口 + 刷新排列。 */
  private async prepareTyping(
    tool: string,
    args: Args,
  ): Promise<
    | {
        ok: true;
        mode: 'background' | 'foreground' | 'off';
        handle: string | undefined;
        expectDisplayId: string | undefined;
      }
    | { ok: false; out: ToolOutcome }
  > {
    const mode = this.mode();
    const given = this.windowArg(args);
    const handle = mode === 'background' ? (given ?? this.lastWindow ?? undefined) : given;
    if (mode === 'background' && !handle) {
      return {
        ok: false,
        out: {
          text: `[${tool} 没执行] 还没有目标窗口：先点击目标窗口或传 window（display_windows 给出的句柄）。`,
          failed: true,
        },
      };
    }
    const lay = await this.ensureLayout(tool);
    if (!lay.ok) return { ok: false, out: lay.out };
    return { ok: true, mode, handle, expectDisplayId: mode === 'background' ? undefined : this.viewDisplayId(lay.ordered) };
  }

  private async doType(args: Args, ctx: ToolCallContext): Promise<ToolOutcome> {
    if (ctx?.signal?.aborted) return this.cancelled('display_type');
    const gate = this.inputGate('display_type');
    if (gate) return gate;
    if (typeof args.text !== 'string') {
      return { text: '[display_type 没执行] text 必须是字符串（最多 2000 字符）。', failed: true };
    }
    const text = args.text;
    if (!text) return { text: '[display_type 没执行] text 是空的。', failed: true };
    if (text.length > 2000) {
      return { text: `[display_type 没执行] text 超过 2000 字符上限（收到 ${text.length} 字符）；请分段输入。`, failed: true };
    }
    const prep = await this.prepareTyping('display_type', args);
    if (!prep.ok) return prep.out;
    if (ctx?.signal?.aborted) return this.cancelled('display_type');
    const { mode, handle } = prep;
    if (mode === 'background') {
      let res: PostReply;
      try {
        res = await this.req<PostReply>({ op: 'post-type', handle: handle!, text });
      } catch (err) {
        return { text: `[display_type 失败] ${errMessage(err)}`, failed: true };
      }
      return this.finishPost(
        'display_type',
        args,
        res,
        `已在后台向窗口 ${res?.postedTo ?? handle} 逐字符投递 ${text.length} 个字符（background：PostMessage WM_CHAR，\\n 发回车；不移动真实光标、不抢焦点；消息投递≠应用响应，请用截图复核）。`,
      );
    }
    const expectDisplayId = prep.expectDisplayId;
    if (!expectDisplayId) {
      return { text: '[display_type 没执行] 最近截图所属显示器已不在当前列表；请重新 display_capture。', failed: true };
    }
    let res: SendReply;
    try {
      res = await this.req<SendReply>({
        op: 'send-type',
        text,
        chunkDelayMs: TYPE_CHUNK_DELAY_MS,
        yield: this.yieldCfg(),
        expectDisplayId,
        ...(handle ? { expectHandle: handle } : {}),
      });
    } catch (err) {
      return { text: `[display_type 失败] ${errMessage(err)}`, failed: true };
    }
    const total = [...text].length;
    const typed = typeof res?.typed === 'number' ? res.typed : total;
    const done =
      typed >= total
        ? `已在前台输入 ${total} 个字符（foreground：SendInput Unicode，与输入法无关，会移动真实光标并抢焦点；每 ${TYPE_CHUNK_SIZE} 字符复查让位，已过前台窗口校验）。`
        : `只输入了 ${typed}/${total} 个字符：用户开始操作，停了下来（foreground：SendInput Unicode）。`;
    return this.finishSend('display_type', args, res, done);
  }

  private async doKey(args: Args): Promise<ToolOutcome> {
    const gate = this.inputGate('display_key');
    if (gate) return gate;
    if (typeof args.keys !== 'string') {
      return { text: '[display_key 没执行] keys 必须是字符串，如 "ctrl+s"、"alt+f4"、"ctrl+a, delete"。', failed: true };
    }
    const spec = args.keys;
    if (spec.length > 200) {
      return { text: `[display_key 没执行] keys 超过 200 字符上限（收到 ${spec.length} 字符）；请拆成多次调用。`, failed: true };
    }
    const parsed = parseKeySpec(spec);
    if (!parsed.ok) return { text: `[display_key 没执行] ${parsed.reason}。`, failed: true };
    const prep = await this.prepareTyping('display_key', args);
    if (!prep.ok) return prep.out;
    const { mode, handle } = prep;
    if (mode === 'background') {
      let res: PostReply;
      try {
        res = await this.req<PostReply>({ op: 'post-key', handle: handle!, chords: parsed.chords });
      } catch (err) {
        return { text: `[display_key 失败] ${errMessage(err)}`, failed: true };
      }
      return this.finishPost(
        'display_key',
        args,
        res,
        `已在后台向窗口 ${res?.postedTo ?? handle} 投递按键 ${spec.trim()}（${parsed.chords.length} 组；background：PostMessage WM_KEYDOWN/WM_KEYUP，不移动真实光标、不抢焦点；消息投递≠应用响应，请用截图复核）。`,
      );
    }
    const expectDisplayId = prep.expectDisplayId;
    if (!expectDisplayId) {
      return { text: '[display_key 没执行] 最近截图所属显示器已不在当前列表；请重新 display_capture。', failed: true };
    }
    let res: SendReply;
    try {
      res = await this.req<SendReply>({
        op: 'send-key',
        chords: parsed.chords,
        yield: this.yieldCfg(),
        expectDisplayId,
        ...(handle ? { expectHandle: handle } : {}),
      });
    } catch (err) {
      return { text: `[display_key 失败] ${errMessage(err)}`, failed: true };
    }
    return this.finishSend(
      'display_key',
      args,
      res,
      `已在前台按键 ${spec.trim()}（${parsed.chords.length} 组，foreground：SendInput 按序按下、逆序松开，会移动真实光标并抢焦点；已过让位与前台窗口校验）。`,
    );
  }
}
