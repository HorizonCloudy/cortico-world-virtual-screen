/**
 * 主进程侧的引擎客户端：fork engine-child.ts 子进程，按请求 id 匹配应答，带超时、重启上限与快速关闭。
 *
 * 只导入 node:child_process、宿主 childExecArgv 与 ipc 类型；不加载 koffi。
 * 重启策略：连续「启动/传输」失败（子进程 error/exit、超时、send 抛错）达上限 3 次后不再启动新子进程，
 * 直接返回带累计原因的 error；任一请求得到 ok:true 应答后计数清零。引擎正常应答的 {ok:false} 属于应用级
 * 错误（引擎还活着、IPC 通），只把该次调用失败、不计入重启计数。
 */
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { childExecArgv } from 'cortico/extensions/runtime.ts';
import type { ChildToMain, EngineLike, EngineRequest, MainToChild } from './ipc.ts';

const ENGINE_FILE = fileURLToPath(new URL('./engine-child.ts', import.meta.url));
const DEFAULT_TIMEOUT_MS = 15_000;
const CAPTURE_TIMEOUT_MS = 30_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const KILL_GRACE_MS = 1500;
const STDERR_TAIL_MAX = 2000;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class EngineClient implements EngineLike {
  private child: ChildProcess | null = null;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private consecutiveFailures = 0;
  private lastError: string | null = null;
  private stderrTail = '';
  private closing = false;
  private closePromise: Promise<void> | null = null;

  /** timeoutMs 覆盖默认请求超时；engineFile 仅供测试注入假子进程脚本（缺省为真实的 engine-child.ts）。 */
  constructor(private readonly opts: { timeoutMs?: number; engineFile?: string } = {}) {}

  private timeoutFor(req: EngineRequest): number {
    const base = this.opts.timeoutMs ?? (req.op === 'capture' ? CAPTURE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
    if ('yield' in req && req.yield && Number.isFinite(req.yield.maxWaitMs)) {
      return base + Math.max(0, req.yield.maxWaitMs);
    }
    return base;
  }

  private appendStderr(chunk: Buffer | string): void {
    this.stderrTail = (this.stderrTail + chunk.toString()).slice(-STDERR_TAIL_MAX);
  }

  private stderrSuffix(): string {
    const t = this.stderrTail.trim();
    return t ? `；子进程 stderr: ${t}` : '';
  }

  private recordFailure(reason: string): void {
    this.consecutiveFailures++;
    this.lastError = reason;
  }

  private rejectPending(err: Error): void {
    for (const [id, p] of [...this.pending]) {
      this.pending.delete(id);
      clearTimeout(p.timer);
      p.reject(err);
    }
  }

  /** 子进程死亡（error/exit/发送失败）：只处理当前子进程，避免重复计数。 */
  private onChildDead(child: ChildProcess, reason: string): void {
    if (this.child !== child) return;
    this.child = null;
    const full = `${reason}${this.stderrSuffix()}`;
    if (!this.closing) this.recordFailure(full);
    this.rejectPending(new Error(full));
  }

  private ensureChild(): ChildProcess {
    if (this.child && this.child.exitCode === null && this.child.connected) return this.child;
    const child = fork(this.opts.engineFile ?? ENGINE_FILE, [], {
      execArgv: childExecArgv(),
      serialization: 'advanced',
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    this.child = child;
    this.stderrTail = '';
    child.stdout?.on('data', (d: Buffer) => this.appendStderr(d));
    child.stderr?.on('data', (d: Buffer) => this.appendStderr(d));
    child.on('message', (msg: ChildToMain) => {
      if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) {
        this.consecutiveFailures = 0;
        this.lastError = null;
        p.resolve(msg.value);
      } else {
        p.reject(new Error(typeof msg.error === 'string' && msg.error ? msg.error : '引擎子进程报告了未知错误'));
      }
    });
    child.on('error', (err: Error) => this.onChildDead(child, `引擎子进程启动/通信失败：${err.message}`));
    child.on('exit', (code, signal) => this.onChildDead(child, `引擎子进程退出（code=${String(code)}, signal=${String(signal)}）`));
    return child;
  }

  async request<T = unknown>(req: EngineRequest): Promise<T> {
    if (this.closing) throw new Error('引擎已关闭');
    if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      throw new Error(
        `引擎子进程连续启动/请求失败 ${this.consecutiveFailures} 次（上限 ${MAX_CONSECUTIVE_FAILURES}），已停止自动重启；最近错误：${this.lastError ?? '未知'}。请检查 koffi 安装、Windows 会话与显示器状态后重启 World（worlds.virtual-screen）。`,
      );
    }
    let child: ChildProcess;
    try {
      child = this.ensureChild();
    } catch (err) {
      const reason = `无法启动引擎子进程：${err instanceof Error ? err.message : String(err)}`;
      this.recordFailure(reason);
      throw new Error(`${reason}（连续失败 ${this.consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}）`);
    }
    const id = ++this.seq;
    const timeoutMs = this.timeoutFor(req);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        const reason = `引擎请求 ${req.op} 超过 ${timeoutMs}ms 未应答`;
        this.recordFailure(reason);
        if (this.child === child) {
          this.child = null;
          try {
            child.kill('SIGKILL');
          } catch {
            // 忽略
          }
        }
        const err = new Error(
          `${reason}；已终止失去响应的引擎子进程，下次调用会重新启动（连续失败 ${this.consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}）${this.stderrSuffix()}`,
        );
        this.rejectPending(err);
        reject(err);
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      const msg: MainToChild = { id, req };
      try {
        child.send(msg, (err: Error | null) => {
          if (!err) return;
          this.onChildDead(child, `向引擎子进程发送请求失败：${err.message}`);
        });
      } catch (err) {
        this.onChildDead(child, `向引擎子进程发送请求失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  /**
   * 终止子进程：先 SIGTERM，1.5 秒后仍未退出则 SIGKILL；不到 2 秒即 resolve（远小于 MODULE_STOP_MS=20s）。
   * 幂等，可重复调用。
   */
  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.rejectPending(new Error('引擎已关闭'));
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) {
      this.closePromise = Promise.resolve();
      return this.closePromise;
    }
    this.closePromise = new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        resolve();
      };
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // 忽略
        }
        finish();
      }, KILL_GRACE_MS);
      child.once('exit', finish);
      try {
        const ok = child.kill('SIGTERM');
        if (!ok) finish();
      } catch {
        finish();
      }
    });
    return this.closePromise;
  }
}
