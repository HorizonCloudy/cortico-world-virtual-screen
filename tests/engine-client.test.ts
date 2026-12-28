/**
 * EngineClient 离线单测：用临时目录里的假子进程脚本（.mjs）覆盖
 *  - 请求超时 → 杀子进程并计失败；连续失败 3 次后拒绝新请求（不再自动重启）
 *  - close() 在子进程响应 SIGTERM 时快速 resolve；忽略 SIGTERM 时 1.5s 后 SIGKILL 仍能 resolve
 * 不加载 koffi、不碰真实显示器。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EngineClient } from '../src/engine-client.ts';

/** 永不应答、忽略 SIGTERM 的子进程：只能被 SIGKILL 结束。 */
const SILENT_STUBBORN = `
process.on('message', () => {});
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`;

/** 正常应答 displays 的极简子进程：不注册 SIGTERM 处理器（默认终止）。 */
const NORMAL_CHILD = `
process.on('message', (m) => {
  if (m && typeof m.id === 'number') {
    process.send({ id: m.id, ok: true, value: { displays: [] } });
  }
});
setInterval(() => {}, 1000);
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vs-engine-client-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeScript(name: string, source: string): string {
  const p = join(dir, name);
  writeFileSync(p, source, 'utf8');
  return p;
}

describe('EngineClient（假子进程）', () => {
  it('请求超时后杀子进程并计失败,连续 3 次后停止自动重启', async () => {
    const script = writeScript('silent.mjs', SILENT_STUBBORN);
    const client = new EngineClient({ engineFile: script, timeoutMs: 150 });
    try {
      await expect(client.request({ op: 'displays' })).rejects.toThrow(/超过 150ms 未应答/);
      await expect(client.request({ op: 'displays' })).rejects.toThrow(/连续失败 2\/3/);
      await expect(client.request({ op: 'displays' })).rejects.toThrow(/连续失败 3\/3/);
      // 第 4 次：达到上限，直接拒绝，不再 fork 新子进程
      await expect(client.request({ op: 'displays' })).rejects.toThrow(/已停止自动重启/);
    } finally {
      await client.close();
    }
  }, 15000);

  it('正常子进程应答后 close() 快速 resolve(远小于 1.5s)', async () => {
    const script = writeScript('normal.mjs', NORMAL_CHILD);
    const client = new EngineClient({ engineFile: script, timeoutMs: 5000 });
    const res = await client.request<{ displays: unknown[] }>({ op: 'displays' });
    expect(res).toEqual({ displays: [] });
    const t0 = Date.now();
    await client.close();
    const dt = Date.now() - t0;
    expect(dt).toBeLessThan(1000);
    // 幂等：再次 close 立即 resolve
    const t1 = Date.now();
    await client.close();
    expect(Date.now() - t1).toBeLessThan(100);
  }, 15000);

  it('进行中的请求在 close() 时被拒绝,close() 在 1.5s 预算内 resolve(Windows 下立即终止)', async () => {
    const script = writeScript('stubborn.mjs', SILENT_STUBBORN);
    const client = new EngineClient({ engineFile: script, timeoutMs: 60000 });
    const pending = client.request({ op: 'displays' }).catch((e: Error) => e);
    // 给 fork 一点时间把子进程拉起来
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    await client.close();
    const dt = Date.now() - t0;
    // Windows 上 child.kill() 直接终止进程；其他平台若忽略 SIGTERM 则由 1.5s 的 SIGKILL 兜底
    expect(dt).toBeLessThan(2000);
    const err = await pending;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('引擎已关闭');
  }, 15000);
});
