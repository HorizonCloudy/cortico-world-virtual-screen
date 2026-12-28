/**
 * 按键规格解析：把 `"ctrl+s"`、`"ctrl+a, delete"` 这类字符串解析成 Windows 虚拟键码序列。
 *
 * 写法参考 Pal-AI-Lab/cortico-world-cua（MIT）的 engine/keys.ts，并按本扩展的契约改写：
 * - 组合键用 `+` 连接；多个组合用 `,` 分隔（也接受空白围绕）；键名大小写不敏感。
 * - 空段（`ctrl++`、`,,`、`ctrl+a, , delete`）视为错误。
 * - 虚拟键码为 Windows VK 码；扩展键（方向键、Delete、Win 等）带 extended 标记。
 */

export interface KeyStroke {
  vk: number;
  extended: boolean;
}

export type KeyChord = KeyStroke[];

export type KeySpecResult = { ok: true; chords: KeyChord[] } | { ok: false; reason: string };

/** 命名键表（键名小写 → 虚拟键码与扩展键标记）。 */
export const KEY_VKS: Readonly<Record<string, KeyStroke>> = (() => {
  const table: Record<string, KeyStroke> = {};
  const add = (names: string[], vk: number, extended = false): void => {
    for (const n of names) table[n] = { vk, extended };
  };
  add(['ctrl', 'control'], 0x11);
  add(['shift'], 0x10);
  add(['alt', 'option'], 0x12);
  add(['win', 'windows', 'meta', 'super', 'cmd', 'command'], 0x5b, true);
  add(['enter', 'return'], 0x0d);
  add(['esc', 'escape'], 0x1b);
  add(['tab'], 0x09);
  add(['space'], 0x20);
  add(['backspace'], 0x08);
  add(['capslock'], 0x14);
  add(['delete', 'del'], 0x2e, true);
  add(['insert', 'ins'], 0x2d, true);
  add(['home'], 0x24, true);
  add(['end'], 0x23, true);
  add(['pageup', 'pgup'], 0x21, true);
  add(['pagedown', 'pgdn'], 0x22, true);
  add(['left'], 0x25, true);
  add(['up'], 0x26, true);
  add(['right'], 0x27, true);
  add(['down'], 0x28, true);
  add(['printscreen', 'prtsc'], 0x2c, true);
  add(['menu', 'apps', 'contextmenu'], 0x5d, true);
  add(['volumeup'], 0xaf, true);
  add(['volumedown'], 0xae, true);
  add(['volumemute', 'mute'], 0xad, true);
  add(['playpause'], 0xb3, true);
  for (let i = 1; i <= 24; i++) add([`f${i}`], 0x6f + i);
  const punct: Record<string, number> = {
    ';': 0xba,
    '=': 0xbb,
    ',': 0xbc,
    '-': 0xbd,
    '.': 0xbe,
    '/': 0xbf,
    '`': 0xc0,
    '[': 0xdb,
    '\\': 0xdc,
    ']': 0xdd,
    "'": 0xde,
  };
  for (const [ch, vk] of Object.entries(punct)) add([ch], vk);
  add(['plus'], 0xbb);
  add(['minus'], 0xbd);
  return table;
})();

function keyStroke(name: string): KeyStroke | null {
  const n = name.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KEY_VKS, n)) return KEY_VKS[n];
  if (/^[a-z]$/.test(n)) return { vk: n.toUpperCase().charCodeAt(0), extended: false };
  if (/^[0-9]$/.test(n)) return { vk: n.charCodeAt(0), extended: false };
  return null;
}

/** 解析按键规格。失败时返回中文原因。 */
export function parseKeySpec(spec: string): KeySpecResult {
  if (typeof spec !== 'string' || !spec.trim()) return { ok: false, reason: '没有给出按键（keys 不能为空）' };
  const chords: KeyChord[] = [];
  for (const part of spec.split(',')) {
    const seg = part.trim();
    if (!seg) return { ok: false, reason: '按键规格里有空组合（检查逗号、加号是否多写）' };
    const names = seg.split('+');
    const chord: KeyChord = [];
    for (const rawName of names) {
      const name = rawName.trim();
      if (!name) return { ok: false, reason: `组合「${seg}」里有空的键名（检查是否多写了 +）` };
      const stroke = keyStroke(name);
      if (!stroke) return { ok: false, reason: `不认识的键「${name}」` };
      chord.push({ vk: stroke.vk, extended: stroke.extended });
    }
    chords.push(chord);
  }
  return { ok: true, chords };
}
