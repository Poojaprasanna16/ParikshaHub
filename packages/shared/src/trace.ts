// One correlation ID follows a request through HTTP calls, events and jobs.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface Trace {
  correlationId: string;
  /** ID of the event that caused the current work, if any. */
  causationId?: string;
}

const storage = new AsyncLocalStorage<Trace>();

export const currentTrace = (): Trace | undefined => storage.getStore();

export const withTrace = <T>(trace: Trace, fn: () => T): T => storage.run(trace, fn);

export const newCorrelationId = (): string => randomUUID();
