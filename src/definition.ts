/** World 定义：id、label、默认配置、preflight、create 与自描述（12 个工具、0 个事件）。 */
import { describeTools, type WorldDefinition } from 'cortico/world.ts';
import { VS_DEFAULTS, VS_ID, type VsConfigSection } from './config.ts';
import { VS_TOOL_DECLS, VS_TOOL_SUMMARIES } from './tools.ts';
import { VirtualScreenWorld } from './world.ts';

export const VIRTUAL_SCREEN_WORLD: WorldDefinition<VsConfigSection> = {
  id: VS_ID,
  label: '虚拟屏幕',
  defaults: () => ({
    ...VS_DEFAULTS,
    screenshot: { ...VS_DEFAULTS.screenshot },
  }),
  // 激活前置检查：仅 Windows（Win32 截图/窗口/输入 + koffi）。只有抛错才是契约行为。
  preflight(ctx) {
    if (process.platform !== 'win32') {
      throw new Error(
        `虚拟屏幕 World 仅支持 Windows：当前系统是 ${process.platform}，无法使用 Win32 截图、窗口枚举与 SendInput/PostMessage（配置段 worlds.${ctx.id}）。`,
      );
    }
  },
  // ctx.cfg 是 worlds.virtual-screen 的活引用：热改的键现读即生效；persist 写回配置。
  create: (ctx) =>
    new VirtualScreenWorld({
      cfg: ctx.cfg,
      persist: (patch) => ctx.persist(patch),
    }),
  describe: {
    tools: describeTools(VS_TOOL_DECLS, VS_TOOL_SUMMARIES),
    events: [],
  },
};
