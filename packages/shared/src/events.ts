// Event envelope and versioning.
//
// Rule for changing an event: only add fields, and bump `version`. A change that
// removes or redefines a field gets a new event type instead. With that rule:
//   - an old message read by new code is upgraded step by step (`upcast`);
//   - a new message read by old code is parsed with the old schema, which
//     ignores the fields it does not know.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { currentTrace, newCorrelationId } from './trace';

export const envelopeSchema = z.object({
  id: z.uuid(),
  type: z.string().min(1),
  version: z.number().int().positive(),
  occurredAt: z.iso.datetime(),
  correlationId: z.string().min(1),
  causationId: z.string().optional(),
  data: z.unknown(),
});

export type Envelope = z.infer<typeof envelopeSchema>;

export interface EventDef<T> {
  type: string;
  version: number;
  schema: z.ZodType<T>;
  /** upcast[n] turns version n data into version n + 1 data. */
  upcast?: Record<number, (data: any) => unknown>;
}

export const defineEvent = <T>(def: EventDef<T>): EventDef<T> => def;

export function createEvent<T>(def: EventDef<T>, data: T, now: Date): Envelope {
  const trace = currentTrace();
  return {
    id: randomUUID(),
    type: def.type,
    version: def.version,
    occurredAt: now.toISOString(),
    correlationId: trace?.correlationId ?? newCorrelationId(),
    causationId: trace?.causationId,
    data: def.schema.parse(data),
  };
}

export function decodeEvent<T>(def: EventDef<T>, envelope: Envelope): T {
  if (envelope.type !== def.type) {
    throw new Error(`expected event ${def.type}, got ${envelope.type}`);
  }
  let data = envelope.data;
  for (let v = envelope.version; v < def.version; v++) {
    const step = def.upcast?.[v];
    if (!step) throw new Error(`no upcast for ${def.type} version ${v}`);
    data = step(data);
  }
  return def.schema.parse(data);
}
