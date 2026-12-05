import { pino } from 'pino';
import { currentTrace } from './trace';

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: process.env.SERVICE_NAME ?? 'unknown' },
  // Adds the correlation ID to every line written while handling a request or event.
  mixin: () => ({ ...currentTrace() }),
});
