import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolCallContext, ToolDef, ToolOutcome } from 'cortico/core/types.ts';
import { dryMountWorld, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { VIRTUAL_SCREEN_WORLD } from '../src/definition.ts';
import { VirtualScreenWorld } from '../src/world.ts';
import { VS_CONFIG_GROUP, VS_DEFAULTS, VS_ID, type VsConfigSection } from '../src/config.ts';
import { VS_TOOL_DECLS, VS_TOOL_SUMMARIES } from '../src/tools.ts';
import { orderedDisplays, layoutOf } from '../src/display.ts';
import {
  FakeEngine,
  TWO_DISPLAYS,
  ONE_DISPLAY,
  FAKE_JPEG,
  type FakeEngineOptions,
} from './helpers/fake-engine.ts';
import { FakeHost, fakeLog } from './helpers/fake-host.ts';

let scratchDir: string;
beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'vs-world-'));
});
afterEach(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

const LAYOUT2 = layoutOf(orderedDisplays(TWO_DISPLAYS));
const CALL_CTX: ToolCallContext = { role: 'test', log: fakeLog };

type CfgOverrides = Partial<Omit<VsConfigSection, 'screenshot'>> & { screenshot?: Partial<VsConfigSection['screenshot']> };

function makeCfg(over: CfgOverrides = {}): VsConfigSection {
  return {
    ...VS_DEFAULTS,
    ...over,
    screenshot: { ...VS_DEFAULTS.screenshot, settleMs: 0, ...(over.screenshot ?? {}) },
  };
}

function toolOf(world: VirtualScreenWorld, name: string): ToolDef {
  const tool = world.tools().find((t) => t.name === name);
  if (!tool) throw new Error(`World 没有工具 ${name}`);
  return tool;
}

async function invoke(
  world: VirtualScreenWorld,
  name: string,
  args: Record<string, unknown> = {},
  ctx: Partial<ToolCallContext> = {},
): Promise<ToolOutcome> {
  const res = await toolOf(world, name).handler(args, { ...CALL_CTX, ...ctx });
  return typeof res === 'string' ? { text: res } : res;
}

function setup(over: CfgOverrides = {}, opts: FakeEngineOptions = {}) {
  const engine = new FakeEngine(opts);
  const cfg = makeCfg(over);
  const world = new VirtualScreenWorld({ cfg, createEngine: () => engine });
  return { engine, cfg, world };
}

async function captured(over: CfgOverrides = {}, opts: FakeEngineOptions = {}, display?: number) {
  const s = setup(over, opts);
  const out = await invoke(s.world, 'display_capture', display === undefined ? {} : { display });
  expect(out.failed, out.text).toBeUndefined();
  return { ...s, out };
}

async function varsOf(world: VirtualScreenWorld): Promise<Record<string, string>> {
  const v = await world.envPromptVars();
  if (!v) throw new Error('envPromptVars 返回空');
  return v;
}

function blob0(out: ToolOutcome): { bytes?: Uint8Array; mime?: string; name?: string; fallbackText?: string; handle?: string } {
  const b = out.blobs?.[0];
  if (!b) throw new Error('回执没有 blobs');
  return b as { bytes?: Uint8Array; mime?: string; name?: string; fallbackText?: string; handle?: string };
}

function getByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function paramsOf(name: string): {
  type?: unknown;
  additionalProperties?: unknown;
  required: string[];
  properties: Record<string, any>;
} {
  const decl = VS_TOOL_DECLS.find((t) => t.name === name);
  if (!decl) throw new Error(`缺工具声明 ${name}`);
  return decl.parameters as {
    type?: unknown;
    additionalProperties?: unknown;
    required: string[];
    properties: Record<string, any>;
  };
}

/* ------------------------------------------------------------------ */
/* 定义与干装载                                                        */
/* ------------------------------------------------------------------ */

describe('定义与干装载', () => {
  it('dryMountWorld 不报失败', async () => {
    const report = await dryMountWorld(VIRTUAL_SCREEN_WORLD, { scratchDir });
    expect(report.failures).toEqual([]);
  });

  it('定义元数据与默认配置(每次返回新对象)', () => {
    expect(VIRTUAL_SCREEN_WORLD.id).toBe('virtual-screen');
    expect(VIRTUAL_SCREEN_WORLD.id).toBe(VS_ID);
    expect(VIRTUAL_SCREEN_WORLD.label).toBe('虚拟屏幕');
    const a = VIRTUAL_SCREEN_WORLD.defaults();
    const b = VIRTUAL_SCREEN_WORLD.defaults();
    expect(a).toEqual(VS_DEFAULTS);
    expect(a.enabled).toBe(false);
    expect(a).not.toBe(b);
    expect(a.screenshot).not.toBe(b.screenshot);
  });

  it('describe: 12 个工具与摘要,事件为空', () => {
    const d = VIRTUAL_SCREEN_WORLD.describe;
    expect(d).toBeTruthy();
    if (!d) return;
    expect(d.events).toEqual([]);
    expect(d.tools.map((t) => t.name)).toEqual(VS_TOOL_DECLS.map((t) => t.name));
    for (const t of d.tools) {
      expect(t.summary, `${t.name} 摘要`).toEqual(VS_TOOL_SUMMARIES[t.name]);
    }
  });

  it('definition.create 用 ctx.cfg 活引用:改 cfg.inputMode 立即可见', async () => {
    const ctx = fakeWorldContext(VIRTUAL_SCREEN_WORLD, { scratchDir });
    const world = VIRTUAL_SCREEN_WORLD.create(ctx);
    expect(world.id).toBe('virtual-screen');
    ctx.cfg.inputMode = 'off';
    const click = world.tools().find((t) => t.name === 'display_click');
    expect(click).toBeTruthy();
    const res = await click!.handler({ x: 10, y: 10 }, CALL_CTX);
    const out = typeof res === 'string' ? { text: res } : res;
    expect(out.failed).toBe(true);
    expect(out.text).toContain('只读模式（inputMode=off）');
  });

  it('preflight: 非 win32 抛错(中文说明仅支持 Windows)', () => {
    expect(typeof VIRTUAL_SCREEN_WORLD.preflight).toBe('function');
    const ctx = fakeWorldContext(VIRTUAL_SCREEN_WORLD, { scratchDir });
    const original = Object.getOwnPropertyDescriptor(process, 'platform');
    expect(original?.configurable).toBe(true);
    try {
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
      expect(() => VIRTUAL_SCREEN_WORLD.preflight!(ctx)).toThrow(/Windows/);
    } finally {
      if (original) Object.defineProperty(process, 'platform', original);
    }
  });

  it('preflight: win32 不抛错', () => {
    if (process.platform !== 'win32') return; // 本机为 win32;其他平台由 preflight 拒绝
    const ctx = fakeWorldContext(VIRTUAL_SCREEN_WORLD, { scratchDir });
    expect(() => VIRTUAL_SCREEN_WORLD.preflight?.(ctx)).not.toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* 配置                                                                */
/* ------------------------------------------------------------------ */

describe('配置: VS_ID / VS_DEFAULTS / VS_CONFIG_GROUP', () => {
  const PREFIX = 'worlds.virtual-screen.';
  const EXPECTED_KEYS = [
    'targetDisplay',
    'inputMode',
    'screenshot.maxWidth',
    'screenshot.maxHeight',
    'screenshot.quality',
    'screenshot.afterAction',
    'screenshot.settleMs',
    'userIdleMs',
    'maxYieldWaitMs',
  ];

  it('VS_ID 与 VS_DEFAULTS 精确等于约定值', () => {
    expect(VS_ID).toBe('virtual-screen');
    expect(VS_DEFAULTS).toEqual({
      enabled: false,
      targetDisplay: '',
      inputMode: 'background',
      screenshot: { maxWidth: 1280, maxHeight: 800, quality: 75, afterAction: true, settleMs: 300 },
      userIdleMs: 2000,
      maxYieldWaitMs: 15000,
    });
  });

  it('ConfigGroup: id/owner,9 个键全部 x-hot,不含 enabled,每个键在 defaults 里有嵌套值', () => {
    expect(VS_CONFIG_GROUP.id).toBe('world:virtual-screen');
    expect(VS_CONFIG_GROUP.owner).toBe('world:virtual-screen');
    expect(VS_CONFIG_GROUP.schema.type).toBe('object');
    const props = VS_CONFIG_GROUP.schema.properties;
    const keys = Object.keys(props);
    expect(keys.sort()).toEqual(EXPECTED_KEYS.map((k) => PREFIX + k).sort());
    expect(keys).not.toContain(PREFIX + 'enabled');
    for (const [path, prop] of Object.entries(props)) {
      expect(prop['x-hot'], `${path} 应标 x-hot:true`).toBe(true);
      expect(typeof prop.title).toBe('string');
      expect(prop.title.length).toBeGreaterThan(0);
      expect(getByPath(VS_DEFAULTS, path.slice(PREFIX.length)), `${path} 在 VS_DEFAULTS 无对应值`).not.toBeUndefined();
      expect(
        getByPath(VIRTUAL_SCREEN_WORLD.defaults(), path.slice(PREFIX.length)),
        `${path} 在 defaults() 无对应值`,
      ).not.toBeUndefined();
    }
  });

  it('inputMode 是字符串枚举 background/foreground/off', () => {
    const prop = VS_CONFIG_GROUP.schema.properties[PREFIX + 'inputMode'];
    expect(prop).toBeTruthy();
    expect(prop.type).toBe('string');
    expect(prop.enum).toEqual(['background', 'foreground', 'off']);
    expect(prop['x-hot']).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 工具声明                                                            */
/* ------------------------------------------------------------------ */

describe('工具声明 VS_TOOL_DECLS / VS_TOOL_SUMMARIES', () => {
  const NAMES = [
    'display_list',
    'display_select',
    'display_capture',
    'display_windows',
    'display_move_window',
    'display_launch',
    'display_click',
    'display_move',
    'display_drag',
    'display_scroll',
    'display_type',
    'display_key',
  ];

  it('12 个工具,名字与顺序固定', () => {
    expect(VS_TOOL_DECLS.map((t) => t.name)).toEqual(NAMES);
  });

  it('每个工具都有中英摘要,不多不少', () => {
    expect(Object.keys(VS_TOOL_SUMMARIES).sort()).toEqual([...NAMES].sort());
    for (const name of NAMES) {
      const s = VS_TOOL_SUMMARIES[name];
      expect(s, `缺 ${name} 摘要`).toBeTruthy();
      expect(typeof s.zh).toBe('string');
      expect(s.zh.length).toBeGreaterThan(0);
      expect(typeof s.en).toBe('string');
      expect(s.en.length).toBeGreaterThan(0);
    }
  });

  it('tools(): 名字与声明一致,每个都带 handler', () => {
    const { world } = setup();
    const tools = world.tools();
    expect(tools.map((t) => t.name)).toEqual(NAMES);
    for (const t of tools) expect(typeof t.handler, `${t.name}.handler`).toBe('function');
  });

  it('tags 按约定', () => {
    const tags = Object.fromEntries(VS_TOOL_DECLS.map((t) => [t.name, [...t.tags]]));
    expect(tags.display_list).toEqual(['read']);
    expect(tags.display_select).toEqual(['write']);
    expect(tags.display_capture).toEqual(['read', 'snapshot']);
    expect(tags.display_windows).toEqual(['read']);
    for (const name of [
      'display_move_window',
      'display_launch',
      'display_click',
      'display_move',
      'display_drag',
      'display_scroll',
      'display_type',
      'display_key',
    ]) {
      expect(tags[name], `${name} tags`).toEqual(['act']);
    }
  });

  it('耗时工具标 interruptible: true', () => {
    const byName = Object.fromEntries(VS_TOOL_DECLS.map((t) => [t.name, t]));
    for (const name of ['display_capture', 'display_drag', 'display_launch', 'display_type']) {
      expect(byName[name].interruptible, `${name}.interruptible`).toBe(true);
    }
  });

  it('所有参数 schema 自洽:additionalProperties:false、required 数组、属性都有描述', () => {
    for (const decl of VS_TOOL_DECLS) {
      const p = paramsOf(decl.name);
      expect(p.type, decl.name).toBe('object');
      expect(p.additionalProperties, `${decl.name}.additionalProperties`).toBe(false);
      expect(typeof p.properties, `${decl.name}.properties`).toBe('object');
      expect(Array.isArray(p.required), `${decl.name}.required 应为数组`).toBe(true);
      expect(typeof decl.description).toBe('string');
      expect(decl.description.length, `${decl.name}.description`).toBeGreaterThan(0);
      for (const key of p.required) {
        expect(p.properties[key], `${decl.name}.required 的 ${key} 不在 properties`).toBeDefined();
      }
      for (const [key, prop] of Object.entries(p.properties)) {
        expect(typeof prop.description, `${decl.name}.${key} 缺 description`).toBe('string');
        expect((prop.description as string).length, `${decl.name}.${key} description 为空`).toBeGreaterThan(0);
      }
    }
  });

  it('display_select: display 为 1 起的整数且必填', () => {
    const p = paramsOf('display_select');
    expect(p.required).toEqual(['display']);
    expect(p.properties.display.type).toBe('integer');
    expect(p.properties.display.minimum).toBe(1);
  });

  it('display_capture / display_windows: 无必填参数,display 可选(1 起编号)', () => {
    const cap = paramsOf('display_capture');
    expect(cap.required).toEqual([]);
    expect(cap.properties.display.type).toBe('integer');
    expect(cap.properties.display.minimum).toBe(1);
    const win = paramsOf('display_windows');
    expect(win.required).toEqual([]);
    expect(win.properties.display.type).toBe('integer');
    expect(win.properties.display.minimum).toBe(1);
  });

  it('display_click / display_move / display_scroll: 坐标基准与范围', () => {
    const click = paramsOf('display_click');
    expect(click.required).toEqual(['x', 'y']);
    expect(click.properties.x.type).toBe('integer');
    expect(click.properties.y.type).toBe('integer');
    expect(click.properties.x.minimum).toBe(0);
    expect(click.properties.y.minimum).toBe(0);
    expect(click.properties.x.description).toContain('display_capture');
    expect(click.properties.y.description).toContain('display_capture');
    expect(click.properties.button.enum).toEqual(['left', 'right', 'middle']);
    expect(click.properties.clicks.minimum).toBe(1);
    expect(click.properties.clicks.maximum).toBe(3);

    const move = paramsOf('display_move');
    expect(move.required).toEqual(['x', 'y']);
    expect(move.properties.x.type).toBe('integer');
    expect(move.properties.y.type).toBe('integer');
    expect(move.properties.x.description).toContain('display_capture');

    const scroll = paramsOf('display_scroll');
    expect(scroll.required).toEqual(['x', 'y']);
    expect(scroll.properties.x.description).toContain('display_capture');
    expect(scroll.properties.down.minimum).toBe(-30);
    expect(scroll.properties.down.maximum).toBe(30);
    expect(scroll.properties.right.minimum).toBe(-30);
    expect(scroll.properties.right.maximum).toBe(30);
  });

  it('display_drag: from/to 为 2 个整数', () => {
    const p = paramsOf('display_drag');
    expect(p.required).toEqual(['from', 'to']);
    for (const key of ['from', 'to']) {
      expect(p.properties[key].type).toBe('array');
      expect(p.properties[key].minItems).toBe(2);
      expect(p.properties[key].maxItems).toBe(2);
      expect(p.properties[key].items.type).toBe('integer');
      expect(p.properties[key].description).toContain('display_capture');
    }
  });

  it('display_type / display_key / display_move_window / display_launch: 必填与上限', () => {
    const type = paramsOf('display_type');
    expect(type.required).toEqual(['text']);
    expect(type.properties.text.type).toBe('string');
    expect(type.properties.text.maxLength).toBe(2000);

    const key = paramsOf('display_key');
    expect(key.required).toEqual(['keys']);
    expect(key.properties.keys.type).toBe('string');

    expect(paramsOf('display_move_window').required).toEqual(['window']);
    for (const k of ['x', 'y', 'width', 'height']) {
      expect(paramsOf('display_move_window').properties[k].maximum, `move_window.${k}.maximum`).toBe(100000);
    }
    expect(key.properties.keys.maxLength).toBe(200);

    const launch = paramsOf('display_launch');
    expect(launch.required).toEqual(['path']);
    expect(launch.properties.path.type).toBe('string');
    expect(launch.properties.args.type).toBe('array');
    expect(launch.properties.args.items.type).toBe('string');
    expect(launch.properties.waitMs.maximum).toBe(10000);
  });

  it('window 参数(可选)是字符串且描述说明来自 display_windows', () => {
    for (const name of [
      'display_move_window',
      'display_click',
      'display_move',
      'display_drag',
      'display_scroll',
      'display_type',
      'display_key',
    ]) {
      const prop = paramsOf(name).properties.window;
      expect(prop, `${name}.window 缺失`).toBeDefined();
      expect(prop.type).toBe('string');
      expect(prop.description).toContain('display_windows');
    }
  });

  it('screenshot 参数(可选)是 boolean', () => {
    for (const name of [
      'display_move_window',
      'display_launch',
      'display_click',
      'display_move',
      'display_drag',
      'display_scroll',
      'display_type',
      'display_key',
    ]) {
      const prop = paramsOf(name).properties.screenshot;
      expect(prop, `${name}.screenshot 缺失`).toBeDefined();
      expect(prop.type).toBe('boolean');
    }
  });
});

/* ------------------------------------------------------------------ */
/* 生命周期、提示词                                                    */
/* ------------------------------------------------------------------ */

describe('生命周期与提示词', () => {
  it('构造时不创建引擎;首次需要引擎的调用才创建,之后复用', async () => {
    const engine = new FakeEngine();
    let created = 0;
    const world = new VirtualScreenWorld({
      cfg: makeCfg(),
      createEngine: () => {
        created++;
        return engine;
      },
    });
    expect(created).toBe(0);
    world.tools();
    await world.envPromptVars();
    world.webUi?.();
    await world.start(new FakeHost());
    expect(created).toBe(0);
    await invoke(world, 'display_list');
    expect(created).toBe(1);
    await invoke(world, 'display_list');
    expect(created).toBe(1);
  });

  it('envPromptVars: 三个键,现读 cfg', async () => {
    const { world, cfg } = setup();
    expect(await varsOf(world)).toEqual({
      'virtual-screen.mode': 'background',
      'virtual-screen.target': '自动',
      'virtual-screen.displays': '未知',
    });
    cfg.inputMode = 'off';
    cfg.targetDisplay = '\\\\.\\DISPLAY2';
    const vars = await varsOf(world);
    expect(vars['virtual-screen.mode']).toBe('off');
    expect(vars['virtual-screen.target']).toBe('\\\\.\\DISPLAY2');
  });

  it('display_list 之后 envPromptVars 报出缓存的显示器数量与富化的目标(编号/id/尺寸)', async () => {
    const { world } = setup();
    await invoke(world, 'display_list');
    const vars = await varsOf(world);
    expect(vars['virtual-screen.displays']).toBe('2');
    // 默认自动：优先非主屏 → DISPLAY2（2560x1440）
    expect(vars['virtual-screen.target']).toBe('编号 2（\\\\.\\DISPLAY2 2560x1440）');
  });

  it('envPromptVars: 有缓存且显式配置 targetDisplay 时同时给出配置串与解析结果;单屏回落主屏', async () => {
    const two = setup();
    await invoke(two.world, 'display_list');
    two.cfg.targetDisplay = '\\\\.\\DISPLAY1';
    expect((await varsOf(two.world))['virtual-screen.target']).toBe('\\\\.\\DISPLAY1 → 编号 1（\\\\.\\DISPLAY1 1920x1080）');

    const one = setup({}, { displays: ONE_DISPLAY });
    await invoke(one.world, 'display_list');
    expect((await varsOf(one.world))['virtual-screen.target']).toBe('编号 1（\\\\.\\DISPLAY1 1920x1080）');

    // 配置无效时退回配置串，不抛错
    const bad = setup();
    await invoke(bad.world, 'display_list');
    bad.cfg.targetDisplay = '\\\\.\\DISPLAY9';
    expect((await varsOf(bad.world))['virtual-screen.target']).toBe('\\\\.\\DISPLAY9');
  });

  it('webUi: 配置组与 ENV_PROMPT 提示词文档,变量与运行时一致', async () => {
    const { world } = setup();
    const decl = world.webUi!()!;
    expect(decl.config).toEqual([VS_CONFIG_GROUP]);
    expect(decl.config?.[0].id).toBe('world:virtual-screen');
    const docs = decl.promptDocs ?? [];
    expect(docs).toHaveLength(1);
    const doc = docs[0];
    const expectedPath = fileURLToPath(new URL('../src/ENV_PROMPT.md', import.meta.url));
    expect(doc.key).toBe('worlds.virtual-screen.envPrompt');
    expect(doc.title).toBe('虚拟屏幕 · 环境提示词');
    expect(doc.role).toBe('envPrompt');
    expect(normalize(doc.path)).toBe(normalize(expectedPath));
    const vars = await varsOf(world);
    const names = (doc.vars ?? []).map((v) => v.name);
    expect([...names].sort()).toEqual(Object.keys(vars).sort());
    for (const v of doc.vars ?? []) expect(v.description.length).toBeGreaterThan(0);
  });

  it('ENV_PROMPT.md 存在且含占位符 {{virtual-screen.mode}}', () => {
    const p = fileURLToPath(new URL('../src/ENV_PROMPT.md', import.meta.url));
    expect(existsSync(p)).toBe(true);
    expect(readFileSync(p, 'utf8')).toContain('{{virtual-screen.mode}}');
  });

  it('start(host) 不抛错;stop() 无引擎时不创建引擎,有引擎时等待 close() 完成', async () => {
    const engine = new FakeEngine();
    let created = 0;
    const bare = new VirtualScreenWorld({
      cfg: makeCfg(),
      createEngine: () => {
        created++;
        return engine;
      },
    });
    const host = new FakeHost();
    await expect(bare.start(host)).resolves.toBeUndefined();
    await bare.stop();
    expect(created).toBe(0);

    // 用过引擎:stop() 调 close() 并等它完成
    const e2 = new FakeEngine();
    const w2 = new VirtualScreenWorld({ cfg: makeCfg(), createEngine: () => e2 });
    await invoke(w2, 'display_list');
    let release!: () => void;
    e2.closeGate = new Promise<void>((r) => {
      release = r;
    });
    let stopped = false;
    const stopping = w2.stop().then(() => {
      stopped = true;
    });
    for (let i = 0; i < 20 && e2.closeCalls === 0; i++) await Promise.resolve();
    expect(e2.closeCalls).toBe(1);
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(e2.closed).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* display_list                                                        */
/* ------------------------------------------------------------------ */

describe('display_list', () => {
  it('两块屏:列编号/id/主屏/物理尺寸/位置,标出目标,附 layout 签名', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_list');
    expect(out.failed).toBeUndefined();
    expect(engine.of('displays').length).toBe(1);
    expect(out.text).toContain('\\\\.\\DISPLAY1');
    expect(out.text).toContain('\\\\.\\DISPLAY2');
    expect(out.text).toContain('主屏');
    expect(out.text).toMatch(/layout/i);
    expect(out.text).toContain(LAYOUT2);
    expect(out.text).toMatch(/1920\s*[x×]\s*1080/);
    expect(out.text).toMatch(/2560\s*[x×]\s*1440/);
    const lines = out.text.split(/\r?\n/);
    const line1 = lines.find((l) => l.includes('DISPLAY1'));
    const line2 = lines.find((l) => l.includes('DISPLAY2'));
    expect(line1, '缺 DISPLAY1 行').toBeTruthy();
    expect(line2, '缺 DISPLAY2 行').toBeTruthy();
    // 默认目标 = 非主屏
    expect(line2).toContain('目标');
    expect(line1).not.toContain('目标');
    expect(out.text).not.toContain('只有 1 块显示器');
  });

  it('只有一块屏:追加「安装虚拟显示驱动」与「可能干扰用户」提示', async () => {
    const { world } = setup({}, { displays: ONE_DISPLAY });
    const out = await invoke(world, 'display_list');
    expect(out.failed).toBeUndefined();
    expect(out.text).toContain(
      '只有 1 块显示器：如需独立屏请先安装虚拟显示驱动或接副屏；当前目标会落在主屏，可能干扰用户',
    );
  });
});

/* ------------------------------------------------------------------ */
/* display_select                                                      */
/* ------------------------------------------------------------------ */

describe('display_select', () => {
  it('选第 2 块屏:调 ctx.persist 写回 targetDisplay=该屏 id', async () => {
    const ctx = fakeWorldContext(VIRTUAL_SCREEN_WORLD, { scratchDir });
    const engine = new FakeEngine();
    const persisted: unknown[] = [];
    const persist = ctx.persist;
    ctx.persist = (patch) => {
      persisted.push(patch);
      persist(patch);
    };
    const world = new VirtualScreenWorld({ cfg: ctx.cfg, persist: ctx.persist, createEngine: () => engine });
    const out = await invoke(world, 'display_select', { display: 2 });
    expect(out.failed).toBeUndefined();
    expect(persisted).toEqual([{ targetDisplay: '\\\\.\\DISPLAY2' }]);
    expect(ctx.cfg.targetDisplay).toBe('\\\\.\\DISPLAY2');
    expect(out.text).toContain('\\\\.\\DISPLAY2');
    expect(engine.of('displays').length).toBe(1);
  });

  it('越界/非整数/非数字编号失败且不写配置', async () => {
    const ctx = fakeWorldContext(VIRTUAL_SCREEN_WORLD, { scratchDir });
    const engine = new FakeEngine();
    let persisted = 0;
    const world = new VirtualScreenWorld({
      cfg: ctx.cfg,
      persist: (p) => {
        persisted++;
        ctx.persist(p);
      },
      createEngine: () => engine,
    });
    for (const bad of [0, 3, 99, 1.5, 'abc'] as unknown[]) {
      const out = await invoke(world, 'display_select', { display: bad });
      expect(out.failed, `display=${String(bad)}`).toBe(true);
      expect(out.text.length).toBeGreaterThan(0);
    }
    expect(persisted).toBe(0);
    expect(ctx.cfg.targetDisplay).toBe('');
  });
});

/* ------------------------------------------------------------------ */
/* display_capture                                                     */
/* ------------------------------------------------------------------ */

describe('display_capture', () => {
  it('默认截目标屏(非主屏):请求 capture 带目标 id 与截图上限,返回 blob 与文本', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_capture');
    expect(out.failed).toBeUndefined();
    expect(engine.last('capture')).toMatchObject({
      op: 'capture',
      displayId: '\\\\.\\DISPLAY2',
      maxWidth: 1280,
      maxHeight: 800,
      quality: 75,
    });
    expect(out.text).toContain('\\\\.\\DISPLAY2');
    expect(out.text).toMatch(/2560\s*[x×]\s*1440/);
    expect(out.text).toMatch(/1280\s*[x×]\s*720/);
    expect(out.text).toContain('0.5');
    expect(out.text).toContain(LAYOUT2);
    expect(out.text).toContain('后续输入坐标');
    expect(out.text).toContain('这张截图的像素');
    expect(out.text).not.toContain('截图为全黑');
    const blob = blob0(out);
    expect(blob.mime).toBe('image/jpeg');
    expect(blob.name).toBe('display-2.jpg');
    expect(blob.fallbackText).toBe('显示器 2（1280x720）的截图（物理 2560 x 1440）');
    expect(Array.from(blob.bytes ?? [])).toEqual(Array.from(FAKE_JPEG));
  });

  it('capture 使用当前配置的截图上限与质量', async () => {
    const { world, engine } = setup({ screenshot: { maxWidth: 1024, maxHeight: 640, quality: 60 } });
    await invoke(world, 'display_capture');
    expect(engine.last('capture')).toMatchObject({ maxWidth: 1024, maxHeight: 640, quality: 60 });
  });

  it('畸形配置(字符串/NaN/越界)被归一化为默认值或区间边界,请求里不出现 NaN', async () => {
    const badCfg = {
      ...VS_DEFAULTS,
      inputMode: 'foreground',
      userIdleMs: 'abc',
      maxYieldWaitMs: NaN,
      screenshot: { maxWidth: 'x', maxHeight: Number.NaN, quality: undefined, afterAction: 'yes', settleMs: 'soon' },
    } as unknown as VsConfigSection;
    const engine = new FakeEngine();
    const world = new VirtualScreenWorld({ cfg: badCfg, createEngine: () => engine });
    const cap = await invoke(world, 'display_capture');
    expect(cap.failed).toBeUndefined();
    expect(engine.last('capture')).toMatchObject({ op: 'capture', maxWidth: 1280, maxHeight: 800, quality: 75 });
    const req = engine.last('capture') as { maxWidth: number; maxHeight: number; quality: number };
    for (const v of [req.maxWidth, req.maxHeight, req.quality]) expect(Number.isFinite(v), String(v)).toBe(true);

    const click = await invoke(world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(click.failed).toBeUndefined();
    expect(engine.last('send-click')).toMatchObject({
      op: 'send-click',
      yield: { userIdleMs: 2000, maxWaitMs: 15000 },
    });

    // 越界值钳到区间边界，有限小数四舍五入
    const clampCfg = {
      ...VS_DEFAULTS,
      inputMode: 'foreground',
      userIdleMs: 999999,
      maxYieldWaitMs: -5,
      screenshot: { maxWidth: 10, maxHeight: 99999, quality: 150.4, afterAction: true, settleMs: 0 },
    } as unknown as VsConfigSection;
    const e2 = new FakeEngine();
    const w2 = new VirtualScreenWorld({ cfg: clampCfg, createEngine: () => e2 });
    expect((await invoke(w2, 'display_capture')).failed).toBeUndefined();
    expect(e2.last('capture')).toMatchObject({ maxWidth: 320, maxHeight: 2160, quality: 95 });
    expect((await invoke(w2, 'display_click', { x: 100, y: 50, screenshot: false })).failed).toBeUndefined();
    expect(e2.last('send-click')).toMatchObject({ yield: { userIdleMs: 30000, maxWaitMs: 0 } });
  });

  it('allBlack 时追加全黑警告、failed=true 且不建立坐标基准(随后输入被拒)', async () => {
    const { world, engine } = setup({}, { capture: { allBlack: true } });
    const out = await invoke(world, 'display_capture');
    expect(out.failed).toBe(true);
    expect(out.text).toContain('截图为全黑：可能锁屏/UAC/受保护内容/显示器配置问题');
    expect(out.text).toContain('本次截图未建立坐标基准（截图为全黑，不能算成功截图）；请重新 display_capture');
    expect(out.text).not.toContain('后续输入坐标');
    expect(out.blobs).toHaveLength(1);
    // 全黑截图后 view 仍未建立：点击被拒并提示先 display_capture，不发 post-click 请求
    const click = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(click.failed).toBe(true);
    expect(click.text).toContain('还没有截图：先调用 display_capture');
    expect(engine.of('post-click').length).toBe(0);
    const type = await invoke(world, 'display_type', { text: 'hi', window: '0x20' });
    expect(type.failed).toBe(true);
    expect(type.text).toContain('还没有截图：先调用 display_capture');
    expect(engine.of('post-type').length).toBe(0);
  });

  it('全黑截图不会覆盖之前的成功 view', async () => {
    const { world, engine } = setup();
    const ok = await invoke(world, 'display_capture');
    expect(ok.failed).toBeUndefined();
    engine.captureReply = { ...engine.captureReply, allBlack: true };
    const black = await invoke(world, 'display_capture');
    expect(black.failed).toBe(true);
    // 旧的成功坐标基准仍有效（动作仍可执行，只是用旧 view 的坐标系）
    const click = await invoke(world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(click.failed).toBeUndefined();
    expect(engine.last('post-click')).toMatchObject({ screenX: 2120, screenY: 100 });
  });

  it('display 参数按 1 起编号指定屏幕,并记录该屏为当前 view', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_capture', { display: 1 });
    expect(out.failed).toBeUndefined();
    expect(engine.last('capture')).toMatchObject({ op: 'capture', displayId: '\\\\.\\DISPLAY1' });
    expect(blob0(out).name).toBe('display-1.jpg');
    expect(blob0(out).fallbackText).toBe('显示器 1（1280x720）的截图（物理 1920 x 1080）');
    // 之后点击落在主屏:屏原点 (0,0),scale=0.5,(100,50) → 物理 (200,100)
    const click = await invoke(world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(click.failed).toBeUndefined();
    expect(engine.last('post-click')).toMatchObject({ op: 'post-click', screenX: 200, screenY: 100 });
  });

  it('display 编号越界失败且不发 capture 请求', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_capture', { display: 9 });
    expect(out.failed).toBe(true);
    expect(out.text.length).toBeGreaterThan(0);
    expect(engine.of('capture').length).toBe(0);
  });

  it('没有显示器时失败且不发 capture 请求', async () => {
    const { world, engine } = setup({}, { displays: [] });
    const out = await invoke(world, 'display_capture');
    expect(out.failed).toBe(true);
    expect(engine.of('capture').length).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* 输入类工具的共同闸门                                                */
/* ------------------------------------------------------------------ */

const INPUT_CALLS: Array<[string, Record<string, unknown>]> = [
  ['display_click', { x: 10, y: 10 }],
  ['display_move', { x: 10, y: 10 }],
  ['display_drag', { from: [10, 10], to: [20, 20] }],
  ['display_scroll', { x: 10, y: 10, down: 1 }],
  ['display_type', { text: 'hi', window: '0x20' }],
  ['display_key', { keys: 'enter', window: '0x20' }],
];

describe('输入类工具的共同闸门', () => {
  it('inputMode=off:全部输入工具失败并注明只读模式,不创建引擎', async () => {
    const engine = new FakeEngine();
    let created = 0;
    const world = new VirtualScreenWorld({
      cfg: makeCfg({ inputMode: 'off' }),
      createEngine: () => {
        created++;
        return engine;
      },
    });
    for (const [name, args] of INPUT_CALLS) {
      const out = await invoke(world, name, args);
      expect(out.failed, name).toBe(true);
      expect(out.text, name).toContain('只读模式（inputMode=off）');
    }
    expect(created).toBe(0);
    expect(engine.requests.length).toBe(0);
  });

  it('inputMode=off:读取类(list/capture/windows/select)仍可用', async () => {
    const ctx = fakeWorldContext(VIRTUAL_SCREEN_WORLD, { scratchDir });
    const engine = new FakeEngine();
    const world = new VirtualScreenWorld({ cfg: makeCfg({ inputMode: 'off' }), persist: ctx.persist, createEngine: () => engine });
    expect((await invoke(world, 'display_list')).failed).toBeUndefined();
    expect((await invoke(world, 'display_capture')).failed).toBeUndefined();
    expect((await invoke(world, 'display_windows')).failed).toBeUndefined();
    expect((await invoke(world, 'display_select', { display: 1 })).failed).toBeUndefined();
  });

  it('没有最近截图:全部输入工具失败并提示先 display_capture,不请求引擎', async () => {
    const { world, engine } = setup();
    for (const [name, args] of INPUT_CALLS) {
      const out = await invoke(world, name, args);
      expect(out.failed, name).toBe(true);
      expect(out.text, name).toContain('还没有截图：先调用 display_capture');
    }
    expect(engine.requests.length).toBe(0);
  });

  it('显示器排列变化后拒绝输入并提示重新 display_capture', async () => {
    const { world, engine } = await captured();
    engine.displays = TWO_DISPLAYS.map((d) => (d.id.endsWith('DISPLAY2') ? { ...d, x: 2000 } : { ...d }));
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('排列已变化');
    expect(engine.of('post-click').length).toBe(0);
  });

  it('坐标越界或非整数:输入失败并带坐标越界原因,不发 input 请求', async () => {
    const { world, engine } = await captured();
    for (const [x, y] of [
      [1280, 10],
      [-1, 10],
      [10, 720],
      [1.5, 10],
    ] as const) {
      const out = await invoke(world, 'display_click', { x, y });
      expect(out.failed, `(${x},${y})`).toBe(true);
      expect(out.text, `(${x},${y})`).toContain('坐标越界');
    }
    expect(engine.of('post-click').length).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* click / move / drag / scroll                                        */
/* ------------------------------------------------------------------ */

describe('display_click / display_move / display_drag / display_scroll', () => {
  it('显式传入非法 clicks 直接失败,不再静默当 1 次', async () => {
    const { world, engine } = await captured();
    for (const bad of [0, 4, 1.5, '2', null, 'x']) {
      const out = await invoke(world, 'display_click', { x: 100, y: 50, clicks: bad });
      expect(out.failed, `clicks=${String(bad)}`).toBe(true);
      expect(out.text).toContain('clicks 必须是 1、2 或 3');
    }
    expect(engine.of('post-click').length).toBe(0);
    // 合法值 1/2/3 仍通过
    for (const ok of [1, 2, 3]) {
      const out = await invoke(world, 'display_click', { x: 100, y: 50, clicks: ok, screenshot: false });
      expect(out.failed, `clicks=${ok}`).toBeUndefined();
      expect(engine.last('post-click')).toMatchObject({ clicks: ok });
    }
  });

  it('foreground 点击回执只说已过让位,不宣称前台窗口校验(只有 type/key 有)', async () => {
    const { world } = await captured({ inputMode: 'foreground' });
    const out = await invoke(world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(out.text).toContain('已过让位');
    expect(out.text).not.toContain('前台窗口校验');
  });

  it('background 点击:post-click 到 屏原点+物理坐标,默认 left/1 次,不传 handle', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBeUndefined();
    const req = engine.last('post-click') as { handle?: string } | undefined;
    expect(req).toMatchObject({ op: 'post-click', screenX: 2120, screenY: 100, button: 'left', clicks: 1 });
    expect(req?.handle).toBeUndefined();
  });

  it('background 点击:显式 button/clicks/window 原样传给 post-click', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_click', { x: 100, y: 50, button: 'right', clicks: 2, window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('post-click')).toMatchObject({
      op: 'post-click',
      screenX: 2120,
      screenY: 100,
      button: 'right',
      clicks: 2,
      handle: '0x20',
    });
  });

  it('background 投递失败:failed 回执说明 PostMessage 失败并建议 foreground 或让用户把窗口留在目标屏', async () => {
    const { world } = await captured({}, { post: { ok: false, reason: 'no window' } });
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('投递失败');
    expect(out.text).toContain('窗口无响应/落点无窗口');
    expect(out.text).toContain('inputMode=foreground');
    expect(out.text).toContain('目标屏');
    // 投递失败不记 lastWindow
    const type = await invoke(world, 'display_type', { text: 'hi' });
    expect(type.failed).toBe(true);
    expect(type.text).toContain('先点击目标窗口或传 window');
  });

  it('background 成功且回执带 postedTo:记住命中窗口,后续 type 不传 window 用它', async () => {
    const { world, engine } = await captured({}, { post: { ok: true, postedTo: '0x20' } });
    const click = await invoke(world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(click.failed).toBeUndefined();
    const type = await invoke(world, 'display_type', { text: '你好', screenshot: false });
    expect(type.failed).toBeUndefined();
    expect(engine.last('post-type')).toMatchObject({ op: 'post-type', handle: '0x20', text: '你好' });
  });

  it('foreground 点击:send-click 带 yield(现读 cfg 的 userIdleMs/maxYieldWaitMs)', async () => {
    const { world, engine } = await captured({ inputMode: 'foreground', userIdleMs: 1234, maxYieldWaitMs: 4321 });
    const out = await invoke(world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('send-click')).toMatchObject({
      op: 'send-click',
      screenX: 2120,
      screenY: 100,
      button: 'left',
      clicks: 1,
      yield: { userIdleMs: 1234, maxWaitMs: 4321 },
    });
  });

  it('foreground 让位失败(yielded):failed 回执注明 yielded,不做动作后截图', async () => {
    const { world, engine } = await captured({ inputMode: 'foreground' }, { send: { yielded: true, waitedMs: 15000 } });
    const capturesBefore = engine.of('capture').length;
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('用户正在操作电脑，本次未执行（yielded）');
    expect(out.blobs).toBeUndefined();
    expect(engine.of('capture').length).toBe(capturesBefore);
  });

  it('foreground 引擎报告 ok:false:failed 回执带原因', async () => {
    const { world } = await captured(
      { inputMode: 'foreground' },
      { send: { yielded: false, waitedMs: 0, ok: false, reason: '注入失败' } },
    );
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('注入失败');
  });

  it('display_move:background → post-move;foreground → send-move 带 yield', async () => {
    const bg = await captured();
    const out = await invoke(bg.world, 'display_move', { x: 100, y: 50, window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(bg.engine.last('post-move')).toMatchObject({ op: 'post-move', screenX: 2120, screenY: 100, handle: '0x20' });

    const fg = await captured({ inputMode: 'foreground' });
    const out2 = await invoke(fg.world, 'display_move', { x: 100, y: 50, screenshot: false });
    expect(out2.failed).toBeUndefined();
    expect(fg.engine.last('send-move')).toMatchObject({
      op: 'send-move',
      screenX: 2120,
      screenY: 100,
      yield: { userIdleMs: 2000, maxWaitMs: 15000 },
    });
  });

  it('display_drag:background → post-drag;foreground → send-drag 带 yield', async () => {
    const bg = await captured();
    const out = await invoke(bg.world, 'display_drag', { from: [100, 50], to: [200, 150], window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(bg.engine.last('post-drag')).toMatchObject({
      op: 'post-drag',
      fromX: 2120,
      fromY: 100,
      toX: 2320,
      toY: 300,
      handle: '0x20',
    });

    const fg = await captured({ inputMode: 'foreground' });
    const out2 = await invoke(fg.world, 'display_drag', { from: [100, 50], to: [200, 150], screenshot: false });
    expect(out2.failed).toBeUndefined();
    expect(fg.engine.last('send-drag')).toMatchObject({
      op: 'send-drag',
      fromX: 2120,
      fromY: 100,
      toX: 2320,
      toY: 300,
      yield: { userIdleMs: 2000, maxWaitMs: 15000 },
    });
  });

  it('display_drag 校验 from/to 至少 2 个整数', async () => {
    const { world, engine } = await captured();
    const bads: Array<Record<string, unknown>> = [
      { from: [1], to: [2, 3] },
      { from: [1, 2], to: [3] },
      { from: ['a', 2], to: [2, 3] },
      { from: 'x', to: [2, 3] },
      { from: [1, 2.5], to: [2, 3] },
      { to: [2, 3] },
    ];
    for (const bad of bads) {
      const out = await invoke(world, 'display_drag', bad);
      expect(out.failed, JSON.stringify(bad)).toBe(true);
    }
    expect(engine.of('post-drag').length).toBe(0);
  });

  it('display_scroll:background → post-scroll,未给的轴默认 0', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_scroll', { x: 100, y: 50, down: 3, screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('post-scroll')).toMatchObject({ op: 'post-scroll', screenX: 2120, screenY: 100, down: 3, right: 0 });

    const out2 = await invoke(world, 'display_scroll', { x: 100, y: 50, right: -2, window: '0x20', screenshot: false });
    expect(out2.failed).toBeUndefined();
    expect(engine.last('post-scroll')).toMatchObject({
      op: 'post-scroll',
      screenX: 2120,
      screenY: 100,
      down: 0,
      right: -2,
      handle: '0x20',
    });
  });

  it('display_scroll:至少一个非 0,范围 -30..30(含边界 30)', async () => {
    const { world, engine } = await captured();
    expect((await invoke(world, 'display_scroll', { x: 100, y: 50 })).failed).toBe(true);
    expect((await invoke(world, 'display_scroll', { x: 100, y: 50, down: 0, right: 0 })).failed).toBe(true);
    expect((await invoke(world, 'display_scroll', { x: 100, y: 50, down: 31 })).failed).toBe(true);
    expect((await invoke(world, 'display_scroll', { x: 100, y: 50, right: -31 })).failed).toBe(true);
    expect(engine.of('post-scroll').length).toBe(0);
    const edge = await invoke(world, 'display_scroll', { x: 100, y: 50, down: 30, screenshot: false });
    expect(edge.failed).toBeUndefined();
    expect(engine.last('post-scroll')).toMatchObject({ down: 30, right: 0 });
  });

  it('display_scroll:foreground → send-scroll 带 yield', async () => {
    const { world, engine } = await captured({ inputMode: 'foreground' });
    const out = await invoke(world, 'display_scroll', { x: 100, y: 50, down: -1, screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('send-scroll')).toMatchObject({
      op: 'send-scroll',
      screenX: 2120,
      screenY: 100,
      down: -1,
      right: 0,
      yield: { userIdleMs: 2000, maxWaitMs: 15000 },
    });
  });
});

/* ------------------------------------------------------------------ */
/* display_type / display_key                                          */
/* ------------------------------------------------------------------ */

describe('display_type / display_key', () => {
  it('foreground 引擎报告 ok:false 时把已输入字符数带入回执', async () => {
    const { world } = await captured(
      { inputMode: 'foreground' },
      { send: { yielded: false, waitedMs: 0, ok: false, reason: '前台窗口已切到主屏', typed: 16 } },
    );
    const out = await invoke(world, 'display_type', { text: 'a'.repeat(40), window: '0x20' });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('前台窗口已切到主屏');
    expect(out.text).toContain('已输入 16 个字符');
  });

  it('background type:无 window 且无 lastWindow 失败并提示先点击或传 window', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_type', { text: '你好' });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('先点击目标窗口或传 window');
    expect(engine.of('post-type').length).toBe(0);
  });

  it('background type:有 window → post-type 原样带文本', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_type', { text: '你好\n', window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('post-type')).toMatchObject({ op: 'post-type', handle: '0x20', text: '你好\n' });
  });

  it('foreground type → send-type 带 expectDisplayId/expectHandle/yield', async () => {
    const { world, engine } = await captured({ inputMode: 'foreground', userIdleMs: 1234, maxYieldWaitMs: 4321 });
    const out = await invoke(world, 'display_type', { text: 'abc', window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('send-type')).toMatchObject({
      op: 'send-type',
      text: 'abc',
      chunkDelayMs: 20,
      yield: { userIdleMs: 1234, maxWaitMs: 4321 },
      expectDisplayId: '\\\\.\\DISPLAY2',
      expectHandle: '0x20',
    });
    const noWin = await invoke(world, 'display_type', { text: 'abc', screenshot: false });
    expect(noWin.failed).toBeUndefined();
    const req = engine.last('send-type') as { expectDisplayId?: string; expectHandle?: string } | undefined;
    expect(req?.expectDisplayId).toBe('\\\\.\\DISPLAY2');
    expect(req?.expectHandle).toBeUndefined();
  });

  it('background key:非法 keys 失败且不发请求', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_key', { keys: 'ctrl+bogus', window: '0x20' });
    expect(out.failed).toBe(true);
    expect(out.text.length).toBeGreaterThan(0);
    expect(engine.of('post-key').length).toBe(0);
  });

  it('display_key:keys 超过 200 字符失败且不发请求', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_key', { keys: 'a,'.repeat(101), window: '0x20' });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('keys 超过 200 字符上限');
    expect(engine.of('post-key').length).toBe(0);
  });

  it('background key:无 window/lastWindow 失败;有则 post-key 带解析后的 chords', async () => {
    const { world, engine } = await captured();
    const noWin = await invoke(world, 'display_key', { keys: 'enter' });
    expect(noWin.failed).toBe(true);
    expect(engine.of('post-key').length).toBe(0);
    const out = await invoke(world, 'display_key', { keys: 'ctrl+s', window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('post-key')).toMatchObject({
      op: 'post-key',
      handle: '0x20',
      chords: [
        [
          { vk: 0x11, extended: false },
          { vk: 0x53, extended: false },
        ],
      ],
    });
  });

  it('foreground key → send-key 带 expectDisplayId/expectHandle/yield', async () => {
    const { world, engine } = await captured({ inputMode: 'foreground' });
    const out = await invoke(world, 'display_key', { keys: 'alt+f4', window: '0x20', screenshot: false });
    expect(out.failed).toBeUndefined();
    expect(engine.last('send-key')).toMatchObject({
      op: 'send-key',
      chords: [
        [
          { vk: 0x12, extended: false },
          { vk: 0x73, extended: false },
        ],
      ],
      yield: { userIdleMs: 2000, maxWaitMs: 15000 },
      expectDisplayId: '\\\\.\\DISPLAY2',
      expectHandle: '0x20',
    });
  });
});

/* ------------------------------------------------------------------ */
/* 动作后截图                                                          */
/* ------------------------------------------------------------------ */

describe('动作后截图', () => {
  it('默认 afterAction=true:点击后等 settleMs 再截当前 view 的屏并附在回执', async () => {
    const { world, engine } = await captured();
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBeUndefined();
    const ops = engine.ops();
    const clickAt = ops.lastIndexOf('post-click');
    const capAt = ops.lastIndexOf('capture');
    expect(clickAt).toBeGreaterThanOrEqual(0);
    expect(capAt).toBeGreaterThan(clickAt);
    expect(engine.last('capture')).toMatchObject({ op: 'capture', displayId: '\\\\.\\DISPLAY2' });
    expect(out.blobs).toHaveLength(1);
    expect(blob0(out).mime).toBe('image/jpeg');
  });

  it('screenshot:false 不附;afterAction=false 时默认不附,但 screenshot:true 仍附', async () => {
    const on = await captured();
    const noShot = await invoke(on.world, 'display_click', { x: 100, y: 50, screenshot: false });
    expect(noShot.failed).toBeUndefined();
    expect(noShot.blobs).toBeUndefined();
    expect(on.engine.of('capture').length).toBe(1); // 只有最初那次 capture

    const off = await captured({ screenshot: { afterAction: false } });
    const noDefault = await invoke(off.world, 'display_click', { x: 100, y: 50 });
    expect(noDefault.failed).toBeUndefined();
    expect(noDefault.blobs).toBeUndefined();
    expect(off.engine.of('capture').length).toBe(1);

    const explicit = await invoke(off.world, 'display_click', { x: 100, y: 50, screenshot: true });
    expect(explicit.failed).toBeUndefined();
    expect(explicit.blobs).toHaveLength(1);
    expect(off.engine.of('capture').length).toBe(2);
  });

  it('click/move/drag/scroll/type/key 都按 afterAction 附截图', async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['display_click', { x: 100, y: 50 }],
      ['display_move', { x: 100, y: 50 }],
      ['display_drag', { from: [100, 50], to: [200, 150] }],
      ['display_scroll', { x: 100, y: 50, down: 1 }],
      ['display_type', { text: 'hi', window: '0x20' }],
      ['display_key', { keys: 'enter', window: '0x20' }],
    ];
    for (const [name, args] of cases) {
      const s = await captured();
      const out = await invoke(s.world, name, args);
      expect(out.failed, name).toBeUndefined();
      expect(s.engine.of('capture').length, name).toBe(2);
      expect(out.blobs?.length, name).toBe(1);
    }
  });

  it('move_window:有有效 view 时动作后截图;没有 view 时不附', async () => {
    const noView = setup();
    const out0 = await invoke(noView.world, 'display_move_window', { window: '副屏', display: 2 });
    expect(out0.failed).toBeUndefined();
    expect(noView.engine.of('capture').length).toBe(0);
    expect(out0.blobs).toBeUndefined();

    const withView = await captured();
    const out = await invoke(withView.world, 'display_move_window', { window: '副屏', display: 2 });
    expect(out.failed).toBeUndefined();
    expect(withView.engine.of('capture').length).toBe(2); // 初始一次 + 动作后一次
    expect(out.blobs).toHaveLength(1);
    const ops = withView.engine.ops();
    expect(ops.lastIndexOf('capture')).toBeGreaterThan(ops.lastIndexOf('move-window'));
  });
});

/* ------------------------------------------------------------------ */
/* display_windows                                                     */
/* ------------------------------------------------------------------ */

describe('display_windows', () => {
  it('默认按目标屏过滤,返回 JSON 数组,rect 为显示器局部物理像素', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_windows');
    expect(out.failed).toBeUndefined();
    expect(engine.of('displays').length).toBe(0);
    expect(engine.of('windows').length).toBe(1);
    const arr = JSON.parse(out.text) as Array<Record<string, any>>;
    expect(Array.isArray(arr)).toBe(true);
    expect(arr).toHaveLength(1);
    const w = arr[0];
    expect(w.handle).toBe('0x20');
    expect(w.title).toBe('记事本 - 副屏');
    expect(w.pid).toBe(200);
    expect(w.minimized).toBe(false);
    expect(w.foreground).toBe(true);
    expect(w.rect).toEqual({ x: 100, y: 50, width: 600, height: 400 });
    expect(w.rectShot).toBeUndefined();
  });

  it('display 参数按 1 起编号选屏', async () => {
    const { world } = setup();
    const out = await invoke(world, 'display_windows', { display: 1 });
    const arr = JSON.parse(out.text) as Array<Record<string, any>>;
    expect(arr).toHaveLength(1);
    expect(arr[0].handle).toBe('0x10');
    expect(arr[0].rect).toEqual({ x: 100, y: 100, width: 800, height: 600 });
  });

  it('view 指向同一块屏且 layout 一致时追加 rectShot(截图像素)', async () => {
    const { world } = await captured();
    const out = await invoke(world, 'display_windows');
    const arr = JSON.parse(out.text) as Array<Record<string, any>>;
    expect(arr).toHaveLength(1);
    expect(arr[0].handle).toBe('0x20');
    expect(arr[0].rect).toEqual({ x: 100, y: 50, width: 600, height: 400 });
    expect(arr[0].rectShot).toEqual({ x: 50, y: 25, width: 300, height: 200 });
  });

  it('view 是另一块屏时不附 rectShot', async () => {
    const { world, engine } = await captured({}, {}, 1); // 先截主屏
    const out = await invoke(world, 'display_windows'); // 默认目标仍是副屏
    const arr = JSON.parse(out.text) as Array<Record<string, any>>;
    expect(arr).toHaveLength(1);
    expect(arr[0].handle).toBe('0x20');
    expect(arr[0].rectShot).toBeUndefined();
    expect(engine.of('windows').length).toBe(1);
  });

  it('排列变化后不附 rectShot', async () => {
    const { world, engine } = await captured();
    engine.displays = TWO_DISPLAYS.map((d) => (d.id.endsWith('DISPLAY2') ? { ...d, x: 2000 } : { ...d }));
    const out = await invoke(world, 'display_windows');
    const arr = JSON.parse(out.text) as Array<Record<string, any>>;
    expect(arr).toHaveLength(1);
    expect(arr[0].handle).toBe('0x20');
    expect(arr[0].rectShot).toBeUndefined();
  });

  it('未传 display 且 targetDisplay 指向不存在的显示器:失败并给出原因,不静默回落主屏', async () => {
    const { world } = setup({ targetDisplay: '\\\\.\\DISPLAY9' });
    const out = await invoke(world, 'display_windows');
    expect(out.failed).toBe(true);
    expect(out.text).toContain('display_windows 没执行');
    expect(out.text).toContain('找不到目标显示器');
    expect(out.text).toContain('\\\\.\\DISPLAY9');
    // 显式合法 display 编号仍可列出该屏窗口
    const byIndex = await invoke(world, 'display_windows', { display: 1 });
    expect(byIndex.failed).toBeUndefined();
    const arr = JSON.parse(byIndex.text) as Array<Record<string, any>>;
    expect(arr).toHaveLength(1);
    expect(arr[0].handle).toBe('0x10');
  });
});

/* ------------------------------------------------------------------ */
/* display_move_window                                                 */
/* ------------------------------------------------------------------ */

describe('display_move_window', () => {
  it('按标题子串定位窗口,默认移到目标屏左上角并保留尺寸(不传 width/height)', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_move_window', { window: '副屏', display: 2 });
    expect(out.failed).toBeUndefined();
    const req = engine.last('move-window') as
      | { op: string; handle?: string; x?: number; y?: number; width?: number; height?: number; maximize?: boolean }
      | undefined;
    expect(req).toMatchObject({ op: 'move-window', handle: '0x20', x: 1920, y: 0 });
    expect(req?.width).toBeUndefined();
    expect(req?.height).toBeUndefined();
    expect(out.text).toContain('0x20');
    expect(out.text).toContain('1920');
    // 没截过图:不附动作后截图
    expect(engine.of('capture').length).toBe(0);
    expect(out.blobs).toBeUndefined();
  });

  it('标题匹配不区分大小写', async () => {
    const { world, engine } = setup(
      {},
      {
        windows: [
          {
            handle: '0x30',
            title: 'Notepad - Untitled',
            pid: 300,
            rect: { x: 2000, y: 100, width: 500, height: 400 },
            minimized: false,
            foreground: false,
          },
        ],
      },
    );
    const out = await invoke(world, 'display_move_window', { window: 'notepad', display: 2 });
    expect(out.failed).toBeUndefined();
    expect(engine.last('move-window')).toMatchObject({ op: 'move-window', handle: '0x30', x: 1920, y: 0 });
  });

  it('handle 精确匹配;显式 x/y/width/height/maximize 按显示器相对物理像素换算', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_move_window', {
      window: '0x20',
      display: 2,
      x: 10,
      y: 20,
      width: 500,
      height: 300,
      maximize: false,
      screenshot: false,
    });
    expect(out.failed).toBeUndefined();
    expect(engine.last('move-window')).toMatchObject({
      op: 'move-window',
      handle: '0x20',
      x: 1930,
      y: 20,
      width: 500,
      height: 300,
    });
  });

  it('多个标题匹配:失败并列出候选 handle', async () => {
    const { world, engine } = setup(
      {},
      {
        windows: [
          { handle: '0xa1', title: '记事本 - 1', pid: 1, rect: { x: 2000, y: 0, width: 100, height: 100 }, minimized: false, foreground: false },
          { handle: '0xb2', title: '记事本 - 2', pid: 2, rect: { x: 2100, y: 0, width: 100, height: 100 }, minimized: false, foreground: false },
        ],
      },
    );
    const out = await invoke(world, 'display_move_window', { window: '记事本' });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('0xa1');
    expect(out.text).toContain('0xb2');
    expect(engine.of('move-window').length).toBe(0);
  });

  it('找不到窗口:失败且不发 move-window', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_move_window', { window: '不存在的窗口' });
    expect(out.failed).toBe(true);
    expect(out.text.length).toBeGreaterThan(0);
    expect(engine.of('move-window').length).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* display_launch(只测校验路径,不真启动进程)                          */
/* ------------------------------------------------------------------ */

describe('display_launch(只测校验路径,不真启动进程)', () => {
  it('相对路径失败', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_launch', { path: 'notepad.exe' });
    expect(out.failed).toBe(true);
    expect(out.text.length).toBeGreaterThan(0);
    expect(engine.of('move-window').length).toBe(0);
  });

  it('不存在的绝对路径失败', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_launch', { path: join(scratchDir, 'no-such-program.exe') });
    expect(out.failed).toBe(true);
    expect(engine.of('move-window').length).toBe(0);
  });

  it('目录不是常规文件,失败', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_launch', { path: scratchDir });
    expect(out.failed).toBe(true);
    expect(engine.of('move-window').length).toBe(0);
  });

  it('args 不是字符串数组时失败(校验先于 spawn)', async () => {
    const dummy = join(scratchDir, 'dummy.txt');
    writeFileSync(dummy, 'not a real program');
    const { world, engine } = setup();
    const bads: Array<Record<string, unknown>> = [
      { path: dummy, args: [123] },
      { path: dummy, args: [null] },
      { path: dummy, args: 'abc' },
      { path: dummy, args: { a: 1 } },
    ];
    for (const bad of bads) {
      const out = await invoke(world, 'display_launch', bad);
      expect(out.failed, JSON.stringify(bad)).toBe(true);
    }
    expect(engine.of('move-window').length).toBe(0);
  });

  it('path 不是字符串失败', async () => {
    const { world } = setup();
    for (const path of [123, null, undefined, {}]) {
      const out = await invoke(world, 'display_launch', { path });
      expect(out.failed, `path=${String(path)}`).toBe(true);
    }
  });

  it('waitMs 只接受 0..10000 的整数(小数/字符串/越界失败,校验先于 spawn)', async () => {
    const dummy = join(scratchDir, 'dummy.txt');
    writeFileSync(dummy, 'not a real program');
    const { world, engine } = setup();
    for (const waitMs of [1.5, '100', -1, 10001, NaN]) {
      const out = await invoke(world, 'display_launch', { path: dummy, waitMs });
      expect(out.failed, `waitMs=${String(waitMs)}`).toBe(true);
      expect(out.text).toContain('waitMs 必须是 0..10000 的整数');
    }
    expect(engine.requests.length).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* 预中止 AbortSignal / 动作后截图失败不误标整体失败                   */
/* ------------------------------------------------------------------ */

describe('预中止 AbortSignal 不向引擎发任何请求', () => {
  it('display_capture:预中止返回已取消,请求数 0', async () => {
    const { world, engine } = setup();
    const out = await invoke(world, 'display_capture', {}, { signal: AbortSignal.abort() });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('display_capture 已取消');
    expect(engine.requests.length).toBe(0);
  });

  it('display_launch:预中止返回已取消,不 spawn、不请求引擎', async () => {
    const dummy = join(scratchDir, 'dummy.txt');
    writeFileSync(dummy, 'not a real program');
    const { world, engine } = setup();
    const out = await invoke(world, 'display_launch', { path: dummy, waitMs: 0 }, { signal: AbortSignal.abort() });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('display_launch 已取消');
    expect(engine.requests.length).toBe(0);
  });

  it('display_drag:预中止返回已取消,不向引擎发新请求', async () => {
    const { world, engine } = await captured();
    const before = engine.requests.length;
    const out = await invoke(
      world,
      'display_drag',
      { from: [100, 50], to: [200, 150], screenshot: false },
      { signal: AbortSignal.abort() },
    );
    expect(out.failed).toBe(true);
    expect(out.text).toContain('display_drag 已取消');
    expect(engine.requests.length).toBe(before);
  });

  it('display_type:预中止返回已取消,不向引擎发新请求', async () => {
    const { world, engine } = await captured();
    const before = engine.requests.length;
    const out = await invoke(world, 'display_type', { text: 'hello', window: '0x20' }, { signal: AbortSignal.abort() });
    expect(out.failed).toBe(true);
    expect(out.text).toContain('display_type 已取消');
    expect(engine.requests.length).toBe(before);
  });
});

describe('动作成功后截图失败不把整次回执标 failed', () => {
  it('动作成功但动作后截图全黑:保留动作成功文案与提示,不标 failed', async () => {
    const { world, engine } = await captured();
    engine.captureReply = { ...engine.captureReply, allBlack: true };
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBeUndefined();
    expect(out.text).toContain('已在截图坐标 (100, 50)');
    expect(out.text).toContain('动作已执行成功；仅动作后截图失败，不代表动作失败，勿重复执行');
    expect(out.text).toContain('截图为全黑');
    expect(engine.of('post-click').length).toBe(1);
  });

  it('动作成功但动作后截图请求抛错:不标 failed,只在文案中说明', async () => {
    const { world, engine } = await captured();
    engine.failOn = (req) => (req.op === 'capture' ? new Error('引擎子进程退出') : null);
    const out = await invoke(world, 'display_click', { x: 100, y: 50 });
    expect(out.failed).toBeUndefined();
    expect(out.text).toContain('已在截图坐标 (100, 50)');
    expect(out.text).toContain('动作已执行成功；仅动作后截图失败，不代表动作失败，勿重复执行');
    expect(out.text).toContain('引擎子进程退出');
  });
});

/* ------------------------------------------------------------------ */
/* 引擎失败与 handler 兜底                                            */
/* ------------------------------------------------------------------ */

describe('引擎失败与 handler 兜底', () => {
  it('createEngine 抛错:工具返回 failed 回执而不抛,tools()/envPromptVars() 仍可用', async () => {
    const world = new VirtualScreenWorld({
      cfg: makeCfg(),
      createEngine: () => {
        throw new Error('引擎起不来');
      },
    });
    const out = await invoke(world, 'display_list');
    expect(out.failed).toBe(true);
    expect(out.text.length).toBeGreaterThan(0);
    expect(await world.envPromptVars()).toBeTruthy();
    expect(world.tools()).toHaveLength(12);
  });

  it('request 失败:返回 failed 回执', async () => {
    const { world, engine } = setup();
    engine.failOn = () => new Error('IPC 断了');
    const out = await invoke(world, 'display_list');
    expect(out.failed).toBe(true);
    expect(out.text.length).toBeGreaterThan(0);
  });

  it('引擎请求全部失败时,每个工具的 handler 都返回 failed 回执且不抛错', async () => {
    const { world, engine } = setup();
    engine.failOn = () => new Error('boom');
    const argsByName: Record<string, Record<string, unknown>> = {
      display_list: {},
      display_select: { display: 1 },
      display_capture: {},
      display_windows: {},
      display_move_window: { window: '副屏' },
      display_launch: { path: 123 },
      display_click: { x: 1, y: 1 },
      display_move: { x: 1, y: 1 },
      display_drag: { from: [1, 1], to: [2, 2] },
      display_scroll: { x: 1, y: 1, down: 1 },
      display_type: { text: 'hi', window: '0x20' },
      display_key: { keys: 'enter', window: '0x20' },
    };
    for (const tool of world.tools()) {
      const out = await invoke(world, tool.name, argsByName[tool.name]);
      expect(out.failed, tool.name).toBe(true);
      expect(typeof out.text, tool.name).toBe('string');
      expect(out.text.length, tool.name).toBeGreaterThan(0);
    }
  });

  it('乱传参数不抛错:每个工具都返回带 text 的回执', async () => {
    const { world } = setup();
    const junk: Array<Record<string, unknown>> = [
      {},
      {
        x: 'abc',
        y: null,
        from: 'x',
        to: 5,
        window: 42,
        display: {},
        path: 123,
        keys: [],
        text: 5,
        args: 'no',
        screenshot: 'yes',
        down: 'a',
        right: null,
        button: 7,
        clicks: 'x',
        maximize: 'yes',
        waitMs: 'soon',
      },
    ];
    for (const tool of world.tools()) {
      for (const args of junk) {
        const res = await tool.handler(args, CALL_CTX);
        const out = typeof res === 'string' ? { text: res } : res;
        expect(typeof out.text, `${tool.name} ${JSON.stringify(args)}`).toBe('string');
      }
    }
  });
});
