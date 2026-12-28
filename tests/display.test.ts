import { describe, it, expect } from 'vitest';
import {
  orderedDisplays,
  layoutOf,
  fitSize,
  resolveTargetDisplay,
  shotPointToGlobal,
  windowOnDisplay,
  rectToLocal,
  rectToShot,
  type RawDisplay,
  type ShotView,
} from '../src/display.ts';

const D1: RawDisplay = { id: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 };
const D2: RawDisplay = { id: '\\\\.\\DISPLAY2', primary: false, x: 1920, y: 0, width: 2560, height: 1440 };

describe('orderedDisplays / layoutOf', () => {
  it('按 x 升序再按 y 升序编号,index 从 1 起', () => {
    const list: RawDisplay[] = [
      { id: 'B', primary: false, x: 0, y: 1080, width: 100, height: 100 },
      { id: 'C', primary: false, x: -1920, y: 0, width: 100, height: 100 },
      { id: 'A', primary: true, x: 0, y: 0, width: 100, height: 100 },
    ];
    const out = orderedDisplays(list);
    expect(out.map((d) => [d.index, d.id])).toEqual([
      [1, 'C'],
      [2, 'A'],
      [3, 'B'],
    ]);
    // 不修改入参、不往原对象上挂 index
    expect((list[0] as RawDisplay & { index?: number }).index).toBeUndefined();
    expect(list.map((d) => d.id)).toEqual(['B', 'C', 'A']);
  });

  it('乱序输入得到稳定的 1..N 编号', () => {
    const out = orderedDisplays([D2, D1]);
    expect(out.map((d) => [d.index, d.id])).toEqual([
      [1, '\\\\.\\DISPLAY1'],
      [2, '\\\\.\\DISPLAY2'],
    ]);
  });

  it('layoutOf 按编号顺序用 | 连接 id@x,y,WxH', () => {
    const out = orderedDisplays([D2, D1]);
    expect(layoutOf(out)).toBe('\\\\.\\DISPLAY1@0,0,1920x1080|\\\\.\\DISPLAY2@1920,0,2560x1440');
  });

  it('layoutOf 空列表为空串', () => {
    expect(layoutOf([])).toBe('');
  });
});

describe('fitSize', () => {
  it('1536x864 缩到 1280x800 以内:1280x720,scale=1280/1536', () => {
    const r = fitSize(1536, 864, 1280, 800);
    expect(r.width).toBe(1280);
    expect(r.height).toBe(720);
    expect(r.scale).toBeCloseTo(1280 / 1536, 6);
  });

  it('比上限小的图不放大,scale=1', () => {
    expect(fitSize(640, 480, 1280, 800)).toEqual({ width: 640, height: 480, scale: 1 });
  });

  it('超宽屏按宽度受限:3840x1080 → 1280x360', () => {
    const r = fitSize(3840, 1080, 1280, 800);
    expect(r.width).toBe(1280);
    expect(r.height).toBe(360);
    expect(r.scale).toBeCloseTo(1 / 3, 6);
  });

  it('竖屏按高度受限:1000x2000 → 400x800', () => {
    const r = fitSize(1000, 2000, 1280, 800);
    expect(r.width).toBe(400);
    expect(r.height).toBe(800);
    expect(r.scale).toBeCloseTo(0.4, 6);
  });

  it('2560x1440 缩到 1280x800 以内:1280x720,scale=0.5', () => {
    const r = fitSize(2560, 1440, 1280, 800);
    expect(r.width).toBe(1280);
    expect(r.height).toBe(720);
    expect(r.scale).toBeCloseTo(0.5, 6);
  });
});

describe('resolveTargetDisplay', () => {
  const two = orderedDisplays([D1, D2]);
  const one = orderedDisplays([D1]);

  it('target 为空:首选非主屏', () => {
    const r = resolveTargetDisplay(two, '');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.display.index).toBe(2);
    expect(r.display.id).toBe('\\\\.\\DISPLAY2');
    expect(r.warning).toBeUndefined();
  });

  it('target 为空且只有主屏:落主屏并警告可能干扰用户', () => {
    const r = resolveTargetDisplay(one, '');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.display.index).toBe(1);
    expect(r.warning).toBeTruthy();
    expect(r.warning).toContain('主屏');
    expect(r.warning).toContain('干扰');
  });

  it('primary 选主屏', () => {
    const r = resolveTargetDisplay(two, 'primary');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.display.index).toBe(1);
    expect(r.display.primary).toBe(true);
  });

  it('secondary 选首个非主屏;没有副屏时落主屏并警告', () => {
    const r2 = resolveTargetDisplay(two, 'secondary');
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.display.index).toBe(2);
      expect(r2.warning).toBeUndefined();
    }
    const r1 = resolveTargetDisplay(one, 'secondary');
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.display.index).toBe(1);
      expect(r1.warning).toBeTruthy();
    }
  });

  it('数字字符串按编号选屏', () => {
    const r1 = resolveTargetDisplay(two, '1');
    const r2 = resolveTargetDisplay(two, '2');
    expect(r1.ok && r1.display.index).toBe(1);
    expect(r2.ok && r2.display.index).toBe(2);
  });

  it('按 id 精确匹配', () => {
    const r = resolveTargetDisplay(two, '\\\\.\\DISPLAY2');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.display.index).toBe(2);
    const r1 = resolveTargetDisplay(two, '\\\\.\\DISPLAY1');
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.display.index).toBe(1);
  });

  it('空 target 优先选非主屏,即使主屏编号靠前或靠后', () => {
    const primaryRight: RawDisplay[] = [
      { id: 'S', primary: false, x: 0, y: 0, width: 100, height: 100 },
      { id: 'P', primary: true, x: 100, y: 0, width: 100, height: 100 },
    ];
    const list = orderedDisplays(primaryRight);
    const auto = resolveTargetDisplay(list, '');
    expect(auto.ok).toBe(true);
    if (auto.ok) {
      expect(auto.display.id).toBe('S');
      expect(auto.warning).toBeUndefined();
    }
  });

  it('未知目标失败,原因里列出可用的编号与 id', () => {
    const r = resolveTargetDisplay(two, '不存在的屏');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain('\\\\.\\DISPLAY1');
    expect(r.reason).toContain('\\\\.\\DISPLAY2');
    expect(r.reason).toContain('1');
    expect(r.reason).toContain('2');
  });

  it('不是精确 id 的子串不匹配;越界编号与 0 也失败', () => {
    expect(resolveTargetDisplay(two, 'DISPLAY2').ok).toBe(false);
    expect(resolveTargetDisplay(two, '3').ok).toBe(false);
    expect(resolveTargetDisplay(two, '0').ok).toBe(false);
    expect(resolveTargetDisplay(one, '2').ok).toBe(false);
  });

  it('没有显示器时失败', () => {
    expect(resolveTargetDisplay([], '').ok).toBe(false);
    expect(resolveTargetDisplay([], 'primary').ok).toBe(false);
    const r = resolveTargetDisplay([], '1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
  });
});

describe('shotPointToGlobal', () => {
  const displays = orderedDisplays([D1, D2]);
  const layout = layoutOf(displays);
  const view2: ShotView = { display: 2, layout, width: 1280, height: 720, scale: 0.5 };

  it('副屏截图像素换算到全局物理坐标(屏原点 + floor(x/scale))', () => {
    expect(shotPointToGlobal(displays, view2, 0, 0)).toEqual({ ok: true, x: 1920, y: 0 });
    expect(shotPointToGlobal(displays, view2, 100, 50)).toEqual({ ok: true, x: 2120, y: 100 });
    expect(shotPointToGlobal(displays, view2, 1279, 719)).toEqual({ ok: true, x: 1920 + 2558, y: 1438 });
  });

  it('主屏截图换算不偏移屏原点', () => {
    const view1: ShotView = { display: 1, layout, width: 960, height: 540, scale: 0.5 };
    expect(shotPointToGlobal(displays, view1, 100, 50)).toEqual({ ok: true, x: 200, y: 100 });
  });

  it('物理像素超出显示器尺寸时钳到宽高上限', () => {
    const raw: RawDisplay = { id: 'D', primary: true, x: 100, y: 50, width: 40, height: 20 };
    const list = orderedDisplays([raw]);
    const view: ShotView = { display: 1, layout: layoutOf(list), width: 30, height: 15, scale: 0.5 };
    // floor(29 / 0.5)=58 > 39,floor(14 / 0.5)=28 > 19
    expect(shotPointToGlobal(list, view, 29, 14)).toEqual({ ok: true, x: 100 + 39, y: 50 + 19 });
  });

  it('坐标越界失败,原因里写着截图尺寸 WxH', () => {
    for (const [x, y] of [[1280, 0], [0, 720], [-1, 0], [0, -1]] as const) {
      const r = shotPointToGlobal(displays, view2, x, y);
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.reason).toContain('坐标越界');
      expect(r.reason).toContain('1280x720');
    }
  });

  it('非整数坐标失败', () => {
    expect(shotPointToGlobal(displays, view2, 1.5, 0).ok).toBe(false);
    expect(shotPointToGlobal(displays, view2, 0, 2.5).ok).toBe(false);
  });

  it('view 指向不存在的显示器编号时失败', () => {
    const r = shotPointToGlobal(displays, { ...view2, display: 3 }, 0, 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
  });
});

describe('windowOnDisplay / rectToLocal / rectToShot', () => {
  const displays = orderedDisplays([D1, D2]);
  const d1 = displays[0];
  const d2 = displays[1];

  it('按矩形中心点判断窗口在哪块屏', () => {
    const rect = { x: 100, y: 100, width: 800, height: 600 }; // 中心 (500,400)
    expect(windowOnDisplay(rect, d1)).toBe(true);
    expect(windowOnDisplay(rect, d2)).toBe(false);
    const rect2 = { x: 1900, y: 100, width: 100, height: 100 }; // 中心 (1950,150)
    expect(windowOnDisplay(rect2, d2)).toBe(true);
    expect(windowOnDisplay(rect2, d1)).toBe(false);
  });

  it('左/上边界包含,右/下边界不包含', () => {
    expect(windowOnDisplay({ x: 1920, y: 0, width: 0, height: 0 }, d2)).toBe(true);
    expect(windowOnDisplay({ x: 1920, y: 0, width: 0, height: 0 }, d1)).toBe(false);
    expect(windowOnDisplay({ x: 1920 + 2560, y: 0, width: 0, height: 0 }, d2)).toBe(false);
    expect(windowOnDisplay({ x: 0, y: 1080, width: 0, height: 0 }, d1)).toBe(false);
  });

  it('rectToLocal 减去显示器原点', () => {
    expect(rectToLocal({ x: 2020, y: 50, width: 600, height: 400 }, d2)).toEqual({ x: 100, y: 50, width: 600, height: 400 });
    expect(rectToLocal({ x: 10, y: 20, width: 30, height: 40 }, d1)).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it('rectToShot 先转显示器局部坐标再乘 scale 并 round', () => {
    const view: ShotView = { display: 2, layout: layoutOf(displays), width: 1280, height: 720, scale: 0.5 };
    expect(rectToShot({ x: 2020, y: 50, width: 600, height: 400 }, d2, view)).toEqual({ x: 50, y: 25, width: 300, height: 200 });
    // 局部 (11,5,101,51) * 0.5 = (5.5,2.5,50.5,25.5) → round → (6,3,51,26)
    expect(rectToShot({ x: 1920 + 11, y: 5, width: 101, height: 51 }, d2, view)).toEqual({ x: 6, y: 3, width: 51, height: 26 });
  });

  it('非整除的 scale 也能正确 round', () => {
    const scale = 1280 / 1920;
    const view: ShotView = { display: 1, layout: layoutOf(displays), width: 1280, height: 720, scale };
    expect(rectToShot({ x: 300, y: 300, width: 300, height: 150 }, d1, view)).toEqual({ x: 200, y: 200, width: 200, height: 100 });
  });
});
