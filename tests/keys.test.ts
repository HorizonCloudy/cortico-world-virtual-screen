import { describe, it, expect } from 'vitest';
import { parseKeySpec, KEY_VKS, type KeyChord } from '../src/keys.ts';

function chordsOf(spec: string): KeyChord[] {
  const r = parseKeySpec(spec);
  if (!r.ok) throw new Error(`parseKeySpec("${spec}") 应成功,却失败: ${r.reason}`);
  return r.chords;
}

function expectFail(spec: string): string {
  const r = parseKeySpec(spec);
  expect(r.ok, `parseKeySpec("${spec}") 应失败`).toBe(false);
  if (r.ok) return '';
  expect(typeof r.reason).toBe('string');
  expect(r.reason.length).toBeGreaterThan(0);
  return r.reason;
}

describe('parseKeySpec 单键与键名', () => {
  const CASES: Array<[string, number, boolean]> = [
    ['enter', 0x0d, false],
    ['return', 0x0d, false],
    ['esc', 0x1b, false],
    ['escape', 0x1b, false],
    ['tab', 0x09, false],
    ['space', 0x20, false],
    ['backspace', 0x08, false],
    ['capslock', 0x14, false],
    ['delete', 0x2e, true],
    ['del', 0x2e, true],
    ['insert', 0x2d, true],
    ['home', 0x24, true],
    ['end', 0x23, true],
    ['pageup', 0x21, true],
    ['pgup', 0x21, true],
    ['pagedown', 0x22, true],
    ['pgdn', 0x22, true],
    ['up', 0x26, true],
    ['down', 0x28, true],
    ['left', 0x25, true],
    ['right', 0x27, true],
    ['ctrl', 0x11, false],
    ['control', 0x11, false],
    ['shift', 0x10, false],
    ['alt', 0x12, false],
    ['f1', 0x70, false],
    ['f12', 0x7b, false],
    ['a', 0x41, false],
    ['z', 0x5a, false],
    ['0', 0x30, false],
    ['9', 0x39, false],
  ];

  for (const [name, vk, extended] of CASES) {
    it(`"${name}" → vk=0x${vk.toString(16)}, extended=${extended}`, () => {
      expect(chordsOf(name)).toEqual([[{ vk, extended }]]);
    });
  }

  it('win / meta 对应 0x5B', () => {
    expect(chordsOf('win')[0][0].vk).toBe(0x5b);
    expect(chordsOf('meta')[0][0].vk).toBe(0x5b);
  });

  it('a-z、0-9 全部可解析', () => {
    for (const ch of 'abcdefghijklmnopqrstuvwxyz0123456789') {
      const chords = chordsOf(ch);
      expect(chords).toHaveLength(1);
      expect(chords[0]).toHaveLength(1);
      expect(chords[0][0].vk).toBe(ch.toUpperCase().charCodeAt(0));
    }
  });

  it('f1-f12 全部可解析', () => {
    for (let i = 1; i <= 12; i++) {
      expect(chordsOf(`f${i}`)[0][0].vk).toBe(0x6f + i);
    }
  });
});

describe('parseKeySpec 组合与多组', () => {
  it('ctrl+s', () => {
    expect(chordsOf('ctrl+s')).toEqual([
      [
        { vk: 0x11, extended: false },
        { vk: 0x53, extended: false },
      ],
    ]);
  });

  it('alt+f4', () => {
    expect(chordsOf('alt+f4')).toEqual([
      [
        { vk: 0x12, extended: false },
        { vk: 0x73, extended: false },
      ],
    ]);
  });

  it('ctrl+a, delete 按逗号分成两组,逗号后的空格被忽略', () => {
    const chords = chordsOf('ctrl+a, delete');
    expect(chords).toHaveLength(2);
    expect(chords[0]).toEqual([
      { vk: 0x11, extended: false },
      { vk: 0x41, extended: false },
    ]);
    expect(chords[1]).toEqual([{ vk: 0x2e, extended: true }]);
  });

  it('三个修饰键组合', () => {
    expect(chordsOf('ctrl+shift+esc')).toEqual([
      [
        { vk: 0x11, extended: false },
        { vk: 0x10, extended: false },
        { vk: 0x1b, extended: false },
      ],
    ]);
  });

  it('键名大小写不敏感', () => {
    expect(chordsOf('CTRL+S')).toEqual(chordsOf('ctrl+s'));
    expect(chordsOf('Alt+F4')).toEqual(chordsOf('alt+f4'));
    expect(chordsOf('Ctrl+A, DELETE')).toEqual(chordsOf('ctrl+a, delete'));
    expect(chordsOf('Enter')).toEqual(chordsOf('enter'));
  });
});

describe('parseKeySpec 错误输入', () => {
  it('空串与纯空白失败', () => {
    expectFail('');
    expectFail('   ');
  });

  it('未知键失败', () => {
    expectFail('ctrl+bogus');
    expectFail('hyperkey+a');
    expectFail('ctrl+不认识的键');
  });

  it('空组合(ctrl++、,,、中间空段)失败', () => {
    expectFail('ctrl++');
    expectFail(',,');
    expectFail('ctrl+a, , delete');
  });
});

describe('KEY_VKS', () => {
  it('导出名称表,覆盖常用命名键', () => {
    expect(KEY_VKS).toBeTruthy();
    expect(typeof KEY_VKS).toBe('object');
    for (const name of ['ctrl', 'shift', 'alt', 'enter', 'esc', 'tab', 'space', 'delete', 'left', 'home', 'end']) {
      expect(KEY_VKS[name], `KEY_VKS 缺 ${name}`).toBeDefined();
    }
  });
});
