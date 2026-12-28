/** World 测试共用的假宿主:记录推送的事件与唤醒口径,其余宿主接口都是空实现。 */
import type { EventEnvelope, Logger, WorldHost, PushOptions } from 'cortico/core/types.ts';

/** 测试用空日志:与 FakeHost.log 同形,供工具调用上下文使用。 */
export const fakeLog = {
  child() {
    return this;
  },
  info() {},
  warn() {},
  error() {},
  debug() {},
  trace() {},
  emit() {},
} as unknown as Logger;

export class FakeHost implements WorldHost {
  events: EventEnvelope[] = [];
  pushDeferred(): void {}
  store = {
    get: () => undefined,
    latestCursor: () => 0,
    range: () => [],
    around: () => [],
    grep: () => [],
  } as unknown as WorldHost['store'];
  blob = (_handle: string): { bytes: Uint8Array; mime: string } | null => null;
  modelFacts = { model: () => 'test', accepts: () => false, contextWindow: () => 128000 };
  log = fakeLog;

  /** 与 events 逐条对齐:唤醒/攒批的口径也要能断言 */
  pushOpts: Array<PushOptions | undefined> = [];

  async pushEvent(e: Omit<EventEnvelope, 'cursor'>, opts?: PushOptions): Promise<EventEnvelope> {
    const full = { ...e, cursor: this.events.length + 1 } as EventEnvelope;
    this.events.push(full);
    this.pushOpts.push(opts);
    return full;
  }
  async drainPendingEvents(): Promise<EventEnvelope[]> {
    return [];
  }
  reportUsage(): void {}
}
