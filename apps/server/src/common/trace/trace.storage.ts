import { AsyncLocalStorage } from 'node:async_hooks';

const traceStorage = new AsyncLocalStorage<string>();

export function runWithTraceId<T>(traceId: string, callback: () => T): T {
  return traceStorage.run(traceId, callback);
}

export function getTraceId(): string | null {
  return traceStorage.getStore() ?? null;
}
