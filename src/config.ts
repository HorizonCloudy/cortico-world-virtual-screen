/**
 * 配置段 `worlds.virtual-screen` 的类型、默认值与 WebUI 配置组。
 * 纯数据与 JSON Schema，不导入宿主运行时模块（type-only 导入会被擦除）。
 */
import type { ConfigGroup } from 'cortico/core/types.ts';

export const VS_ID = 'virtual-screen';

export type VsInputMode = 'background' | 'foreground' | 'off';

/** config.json 的 worlds.virtual-screen 段，默认禁用；bot 或部署可启用。 */
export interface VsConfigSection {
  enabled: boolean;
  /** 目标显示器：空=自动（首选非主屏，没有则主屏并提示）；也接受 `\\.\DISPLAY2`、primary、secondary 或 1 起序号。 */
  targetDisplay: string;
  /** 输入模式：background=PostMessage 定向窗口（不移动真实光标、不抢焦点，但对部分窗口无效）；foreground=SendInput（移动真实光标并抢焦点，带让位）；off=只读。 */
  inputMode: VsInputMode;
  screenshot: {
    /** JPEG 截图最大宽（物理像素的等比缩放上限）。 */
    maxWidth: number;
    /** JPEG 截图最大高。 */
    maxHeight: number;
    /** JPEG 质量 1–100。 */
    quality: number;
    /** 输入类工具做完后默认附一张截图。 */
    afterAction: boolean;
    /** 动作后截图前等待的毫秒数。 */
    settleMs: number;
  };
  /** foreground 让位：用户需要静止这么久才允许注入。 */
  userIdleMs: number;
  /** foreground 让位最多等待；超时不执行。 */
  maxYieldWaitMs: number;
}

export const VS_DEFAULTS: VsConfigSection = {
  enabled: false,
  targetDisplay: '',
  inputMode: 'background',
  screenshot: {
    maxWidth: 1280,
    maxHeight: 800,
    quality: 75,
    afterAction: true,
    settleMs: 300,
  },
  userIdleMs: 2000,
  maxYieldWaitMs: 15000,
};

const K = `worlds.${VS_ID}`;

/** World 配置的 JSON Schema 声明（不含 enabled；每个键在 VS_DEFAULTS 里有嵌套对应值）。 */
export const VS_CONFIG_GROUP: ConfigGroup = {
  id: `world:${VS_ID}`,
  owner: `world:${VS_ID}`,
  schema: {
    type: 'object',
    title: '虚拟屏幕',
    properties: {
      [`${K}.targetDisplay`]: {
        type: 'string',
        title: '目标显示器',
        description: '空=自动（首选非主屏，没有则主屏并可能干扰用户）；也可写 \\\\.\\DISPLAY2、primary、secondary 或 1 起序号。',
        'x-hot': true,
      },
      [`${K}.inputMode`]: {
        type: 'string',
        enum: ['background', 'foreground', 'off'],
        title: '输入模式',
        description:
          'off=只读（仅列表/截图/窗口/选择）；background=PostMessage 定向窗口，不移动真实光标、不抢焦点，但对 Electron/Chromium、提权窗口(UIPI)、游戏等常无效；foreground=SendInput 到目标屏坐标（会移动真实光标并抢焦点，带让位；display_type / display_key 另带前台窗口校验）。',
        'x-hot': true,
      },
      [`${K}.screenshot.maxWidth`]: {
        type: 'integer',
        title: '截图最大宽',
        minimum: 320,
        maximum: 3840,
        'x-suffix': 'px',
        description: 'JPEG 截图等比缩放的最大宽度。',
        'x-hot': true,
      },
      [`${K}.screenshot.maxHeight`]: {
        type: 'integer',
        title: '截图最大高',
        minimum: 240,
        maximum: 2160,
        'x-suffix': 'px',
        description: 'JPEG 截图等比缩放的最大高度。',
        'x-hot': true,
      },
      [`${K}.screenshot.quality`]: {
        type: 'integer',
        title: '截图质量',
        minimum: 30,
        maximum: 95,
        description: 'JPEG 编码质量。',
        'x-hot': true,
      },
      [`${K}.screenshot.afterAction`]: {
        type: 'boolean',
        title: '操作后附截图',
        description: '输入类工具执行成功后默认附一张目标屏截图；单次调用可用 screenshot 参数覆盖。',
        'x-hot': true,
      },
      [`${K}.screenshot.settleMs`]: {
        type: 'integer',
        title: '截图前等待',
        minimum: 0,
        maximum: 5000,
        'x-suffix': 'ms',
        description: '动作完成后等待多久再截动作后截图。',
        'x-hot': true,
      },
      [`${K}.userIdleMs`]: {
        type: 'integer',
        title: '让位时长（foreground）',
        minimum: 0,
        maximum: 30000,
        'x-suffix': 'ms',
        description: 'foreground 模式：用户静止这么久才允许注入鼠标键盘。',
        'x-hot': true,
      },
      [`${K}.maxYieldWaitMs`]: {
        type: 'integer',
        title: '让位最多等待（foreground）',
        minimum: 0,
        maximum: 120000,
        'x-suffix': 'ms',
        description: 'foreground 模式：等待用户停手的最长时间，超时则本次不执行。',
        'x-hot': true,
      },
    },
  },
};
