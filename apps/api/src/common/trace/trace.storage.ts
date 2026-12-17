import { AsyncLocalStorage } from 'node:async_hooks';

const traceStorage = new AsyncLocalStorage<string>();
/** 同一请求内是否已写过审计：用于 401/403 去重，一次越权只留一条 */
const auditFlagStorage = new AsyncLocalStorage<{ written: boolean }>();

export function runWithTraceId<T>(traceId: string, callback: () => T): T {
  return traceStorage.run(traceId, () => auditFlagStorage.run({ written: false }, callback));
}

export function getTraceId(): string | null {
  return traceStorage.getStore() ?? null;
}

export function markAuditWritten(): void {
  const store = auditFlagStorage.getStore();
  if (store) {
    store.written = true;
  }
}

export function hasAuditWritten(): boolean {
  return auditFlagStorage.getStore()?.written === true;
}
