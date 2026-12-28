/**
 * 12 个 `display_*` 工具的声明、参数 Schema 与给人看的中英摘要。
 * 文案按契约收紧：不写「不干扰用户」类绝对承诺；写清坐标基准、两种输入模式的局限与隐私边界。
 */
import type { ToolDef } from 'cortico/core/types.ts';

const DISPLAY_ARG = {
  type: 'integer',
  minimum: 1,
  description: '显示器编号（1 起，display_list 给出的编号）；省略时使用配置的目标显示器。',
};

const WINDOW_ARG = {
  type: 'string',
  description:
    '窗口句柄（display_windows 返回的十六进制 handle；不区分大小写）。background 下省略时：display_type / display_key 使用最近一次后台点击命中的窗口，其余按落点所在窗口；foreground 下仅 display_type / display_key 用它做前台窗口校验，其余输入工具忽略此参数。',
};

const WINDOW_ARG_FOR_WINDOWS = {
  type: 'string',
  description: '窗口句柄（display_windows 返回的十六进制 handle）或标题里的一段文字（不区分大小写）；先用 display_windows 确认，匹配多个时会失败并列出候选句柄。',
};

const SCREENSHOT_ARG = {
  type: 'boolean',
  description: '做完后是否附一张目标屏截图；省略时按配置 screenshot.afterAction（默认附）。',
};

const SHOT_X = {
  type: 'integer',
  minimum: 0,
  description: '横坐标（整数）：最近一张 display_capture 截图的像素（不是物理像素；换算：显示器局部物理坐标 = floor(截图像素 ÷ scale)）。',
};

const SHOT_Y = {
  type: 'integer',
  minimum: 0,
  description: '纵坐标（整数）：最近一张 display_capture 截图的像素（不是物理像素；换算：显示器局部物理坐标 = floor(截图像素 ÷ scale)）。',
};

const INPUT_MODE_NOTE =
  'inputMode=background 用 PostMessage 定向投递（不移动真实光标、不抢焦点），但对 Electron/Chromium 窗口、提权窗口(UIPI)、游戏等常无效；回执会说明投递结果，无效时切 inputMode=foreground（会移动真实光标并抢焦点，带让位；display_type / display_key 另带前台窗口校验）或告知用户手动操作。inputMode=off 时本工具拒绝。';

export const VS_TOOL_DECLS: ReadonlyArray<Omit<ToolDef, 'handler'>> = [
  {
    name: 'display_list',
    description:
      '列出全部显示器：编号（1 起，按 x 再按 y 从左到右从上到下）、设备 id（如 \\\\.\\DISPLAY1）、是否主屏、物理像素尺寸与位置、当前目标、排列签名 layout。只有 1 块屏时会提示安装虚拟显示驱动或接副屏（目标会落在主屏，可能干扰用户）。',
    tags: ['read'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: [],
    },
  },
  {
    name: 'display_select',
    description:
      '把目标显示器切到指定编号并写回配置 worlds.virtual-screen.targetDisplay。坐标换算与截图都跟随目标显示器；切换后建议重新 display_capture。',
    tags: ['write'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        display: {
          type: 'integer',
          minimum: 1,
          description: '要设为目标的显示器编号（1 起，先用 display_list 查看）。',
        },
      },
      required: ['display'],
    },
  },
  {
    name: 'display_capture',
    description:
      '截取指定或目标显示器，返回 JPEG 图片附件与文本（编号、设备 id、物理分辨率、截图尺寸、scale、layout、是否目标）。后续所有输入类工具的 (x, y) 都是这张截图的像素；排列变化后旧截图坐标会被拒绝，需要重新截图。截图为全黑（锁屏/UAC/受保护内容/显示器配置问题）时会如实警告并标记失败，且不会建立坐标基准（需重新 display_capture）。截图内容会发送给模型端点，附件由宿主 Core 存到 data/media。',
    tags: ['read', 'snapshot'],
    interruptible: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        display: DISPLAY_ARG,
      },
      required: [],
    },
  },
  {
    name: 'display_windows',
    description:
      '列出可见、有标题的顶层窗口（按 z-order 自上而下）：handle（十六进制句柄）、title、pid、rect（目标显示器局部物理像素）、rectShot（当最近一次 display_capture 截的是同一块屏且排列未变时给出，截图像素）、minimized、foreground、display（所属显示器编号）。默认只列目标显示器上的窗口；用 display 参数指定其他屏。窗口 handle 供 display_move_window / display_click / display_type / display_key 等使用。',
    tags: ['read'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        display: DISPLAY_ARG,
      },
      required: [],
    },
  },
  {
    name: 'display_move_window',
    description:
      '用 SetWindowPos 把指定窗口移到目标显示器（SWP_NOACTIVATE，不激活窗口）。window 用 display_windows 的句柄或标题子串（不区分大小写）。x/y/width/height 是「目标显示器物理像素、相对该显示器左上角」（不是截图像素）：省略 x/y 时移到目标显示器左上角，省略 width/height 时保留原尺寸；maximize=true 时把窗口铺到目标显示器工作区。有最近截图且未关闭截图时附动作后截图。',
    tags: ['act'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        window: WINDOW_ARG_FOR_WINDOWS,
        display: DISPLAY_ARG,
        x: { type: 'integer', minimum: 0, maximum: 100000, description: '目标显示器局部物理像素横坐标（相对该显示器左上角，不是截图像素）；省略=0；最大 100000。' },
        y: { type: 'integer', minimum: 0, maximum: 100000, description: '目标显示器局部物理像素纵坐标（相对该显示器左上角，不是截图像素）；省略=0；最大 100000。' },
        width: { type: 'integer', minimum: 1, maximum: 100000, description: '新宽度（物理像素）；省略=保留原宽；最大 100000。' },
        height: { type: 'integer', minimum: 1, maximum: 100000, description: '新高度（物理像素）；省略=保留原高；最大 100000。' },
        maximize: { type: 'boolean', description: 'true=铺满目标显示器工作区（不激活）；默认 false。' },
        screenshot: SCREENSHOT_ARG,
      },
      required: ['window'],
    },
  },
  {
    name: 'display_launch',
    description:
      '启动一个可执行文件并尝试把它的主窗口移到目标显示器（无 shell，args 为字符串数组；不会自动提权，被启动进程继承当前权限；该进程在 World stop 后仍存活，不会随扩展结束）。path 必须是绝对路径、存在且为常规文件。启动后在 waitMs 内轮询窗口列表，找不到该 pid 的可见顶层窗口会如实回报（不假装已移屏）。',
    tags: ['act'],
    interruptible: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: '可执行文件的绝对路径（如 C:\\\\Program Files\\\\App\\\\app.exe）；相对路径会被拒绝。' },
        args: {
          type: 'array',
          items: { type: 'string' },
          description: '传给程序的命令行参数数组（逐项原样传递，不经 shell 拼接）。',
        },
        display: DISPLAY_ARG,
        waitMs: {
          type: 'integer',
          minimum: 0,
          maximum: 10000,
          description: '等待主窗口出现的毫秒数（0..10000 的整数），默认 3000。',
        },
        screenshot: SCREENSHOT_ARG,
      },
      required: ['path'],
    },
  },
  {
    name: 'display_click',
    description:
      `在 (x, y) 点击鼠标。${INPUT_MODE_NOTE} 坐标是最近一张 display_capture 截图的像素，需先截图；排列变化后旧坐标会被拒绝。`,
    tags: ['act'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        x: SHOT_X,
        y: SHOT_Y,
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: '鼠标键，默认 left。' },
        clicks: {
          type: 'integer',
          minimum: 1,
          maximum: 3,
          description:
            '点击次数：1 单击（默认）、2 双击、3 三击。foreground 用真实按键连击；background 下是向窗口投递 WM_*BUTTONDOWN/UP 加 WM_*DBLCLK 的消息序列，不保证所有应用（尤其 Electron/Chromium 或自绘控件）都按系统双击/三击识别，结果请用截图复核。',
        },
        window: WINDOW_ARG,
        screenshot: SCREENSHOT_ARG,
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'display_move',
    description:
      `把鼠标移到 (x, y) 不点击（悬停/出提示）。${INPUT_MODE_NOTE} 坐标是最近一张 display_capture 截图的像素。`,
    tags: ['act'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        x: SHOT_X,
        y: SHOT_Y,
        window: WINDOW_ARG,
        screenshot: SCREENSHOT_ARG,
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'display_drag',
    description:
      `按住左键从 from 拖到 to 再松开。${INPUT_MODE_NOTE} from/to 是最近一张 display_capture 截图的像素坐标。`,
    tags: ['act'],
    interruptible: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: {
          type: 'array',
          items: { type: 'integer' },
          minItems: 2,
          maxItems: 2,
          description: '[x, y] 起点：最近一张 display_capture 截图的像素坐标。',
        },
        to: {
          type: 'array',
          items: { type: 'integer' },
          minItems: 2,
          maxItems: 2,
          description: '[x, y] 终点：最近一张 display_capture 截图的像素坐标。',
        },
        window: WINDOW_ARG,
        screenshot: SCREENSHOT_ARG,
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'display_scroll',
    description:
      `在 (x, y) 滚动滚轮。down 为正向下、为负向上；right 为正向右、为负向左；单位是滚轮格（-30..30，至少一个非 0）。${INPUT_MODE_NOTE} 坐标是最近一张 display_capture 截图的像素。`,
    tags: ['act'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        x: SHOT_X,
        y: SHOT_Y,
        down: { type: 'integer', minimum: -30, maximum: 30, description: '纵向滚动格数：正=向下，负=向上，0=不纵向滚。' },
        right: { type: 'integer', minimum: -30, maximum: 30, description: '横向滚动格数：正=向右，负=向左，0=不横向滚。' },
        window: WINDOW_ARG,
        screenshot: SCREENSHOT_ARG,
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'display_type',
    description:
      `输入一段文字（任何语言；\\n 会按回车）。${INPUT_MODE_NOTE} background 用 WM_CHAR 发给 window（省略时用最近一次后台点击命中的窗口）；foreground 用 SendInput Unicode 发到当前前台窗口，但会先校验前台窗口位于目标显示器（或等于 window 句柄），按 16 字符分段并在用户开始操作时停止。`,
    tags: ['act'],
    interruptible: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', maxLength: 2000, description: '要输入的文字，最多 2000 字符；\\n 表示回车。' },
        window: WINDOW_ARG,
        screenshot: SCREENSHOT_ARG,
      },
      required: ['text'],
    },
  },
  {
    name: 'display_key',
    description:
      `按键或组合键：用 + 连接同时按的键，用逗号分隔先后（如 "ctrl+s"、"alt+f4"、"ctrl+a, delete"、"enter"）。${INPUT_MODE_NOTE} background 用 WM_KEYDOWN/UP 发给 window（省略时用最近一次后台点击命中的窗口）；foreground 用 SendInput，但会先校验前台窗口位于目标显示器（或等于 window 句柄）。`,
    tags: ['act'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        keys: {
          type: 'string',
          maxLength: 200,
          description:
            '按键规格（最多 200 字符）：+ 连接同时按的键，逗号分隔多个组合；键名大小写不敏感（a-z、0-9、ctrl、shift、alt、win、enter、esc、tab、space、backspace、delete、insert、home、end、pageup、pagedown、up、down、left、right、f1 到 f24 等）。',
        },
        window: WINDOW_ARG,
        screenshot: SCREENSHOT_ARG,
      },
      required: ['keys'],
    },
  },
];

export const VS_TOOL_SUMMARIES: Readonly<Record<string, { zh: string; en: string }>> = {
  display_list: {
    zh: '列出显示器（编号、主屏、物理尺寸、位置、目标与排列签名），单屏时提示安装虚拟显示驱动或接副屏。',
    en: 'Lists displays (index, primary, physical size, position, target and layout signature) and warns on a single display.',
  },
  display_select: {
    zh: '切换目标显示器并写回配置 worlds.virtual-screen.targetDisplay。',
    en: 'Selects the target display and persists it to worlds.virtual-screen.targetDisplay.',
  },
  display_capture: {
    zh: '截取目标显示器返回 JPEG 与坐标系说明（后续输入坐标=这张截图的像素）；全黑会如实警告。',
    en: 'Captures the target display as JPEG and records the coordinate frame for later input; warns honestly when all black.',
  },
  display_windows: {
    zh: '列出目标显示器上的可见顶层窗口（句柄、标题、pid、局部物理 rect、可选的截图像素 rectShot）。',
    en: 'Lists visible top-level windows on the target display (handle, title, pid, local rect, optional rectShot).',
  },
  display_move_window: {
    zh: '按句柄或标题把窗口移到目标显示器（不激活）；坐标相对目标显示器左上角、物理像素。',
    en: 'Moves a window to the target display without activating it; coordinates are display-local physical pixels.',
  },
  display_launch: {
    zh: '以绝对路径无 shell 启动程序（不提权），轮询找到其主窗口后移到目标显示器；进程在 World stop 后仍存活。',
    en: 'Launches an absolute-path program without a shell (no elevation) and moves its main window to the target display; the process outlives World stop.',
  },
  display_click: {
    zh: '在最近截图坐标 (x, y) 点击；background 用 PostMessage 投递，foreground 用 SendInput 并让位。',
    en: 'Clicks at screenshot pixel (x, y) via PostMessage in background mode or SendInput with yielding in foreground mode.',
  },
  display_move: {
    zh: '把鼠标移到最近截图坐标 (x, y) 不点击。',
    en: 'Moves the pointer to screenshot pixel (x, y) without clicking.',
  },
  display_drag: {
    zh: '在最近截图坐标里从 from 拖到 to（按住左键）。',
    en: 'Drags with the left button from to between screenshot pixel coordinates.',
  },
  display_scroll: {
    zh: '在最近截图坐标 (x, y) 滚动滚轮（格数，down/right 正负表示方向）。',
    en: 'Scrolls the wheel at screenshot pixel (x, y) by notches in either direction.',
  },
  display_type: {
    zh: '输入文字（支持任意语言，\\n 为回车）；background 发 WM_CHAR，foreground 发 Unicode 并要求前台窗口在目标屏。',
    en: 'Types arbitrary text (\\n sends Enter) via WM_CHAR in background mode or guarded Unicode SendInput in foreground mode.',
  },
  display_key: {
    zh: '按键或组合键（如 ctrl+s、alt+f4）；background 发 WM_KEYDOWN/UP，foreground 经前台窗口校验后发 SendInput。',
    en: 'Presses keys or chords (e.g. ctrl+s, alt+f4) via WM_KEYDOWN/UP or guarded SendInput.',
  },
};
