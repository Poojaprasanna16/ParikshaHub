import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createEvent, decodeEvent, defineEvent } from '../src/events';
import { withTrace } from '../src/trace';

const v1 = defineEvent({ type: 'demo.paid', version: 1, schema: z.object({ amount: z.number() }) });
const v2 = defineEvent({
  type: 'demo.paid',
  version: 2,
  schema: z.object({ amount: z.number(), currency: z.string() }),
  upcast: { 1: (old) => ({ ...old, currency: 'INR' }) },
});
const now = new Date('2026-01-01T00:00:00Z');

describe('event versioning', () => {
  it('lets new code read an old message', () => {
    const old = createEvent(v1, { amount: 500 }, now);
    expect(decodeEvent(v2, old)).toEqual({ amount: 500, currency: 'INR' });
  });

  it('lets old code read a new message', () => {
    const newer = createEvent(v2, { amount: 500, currency: 'INR' }, now);
    expect(decodeEvent(v1, newer)).toEqual({ amount: 500 });
  });

  it('rejects a message missing a required field', () => {
    const bad = { ...createEvent(v1, { amount: 500 }, now), data: {} };
    expect(() => decodeEvent(v1, bad)).toThrow();
  });

  it('carries the correlation and causation IDs of the current work', () => {
    const event = withTrace({ correlationId: 'c-1', causationId: 'e-0' }, () =>
      createEvent(v1, { amount: 1 }, now),
    );
    expect(event).toMatchObject({ correlationId: 'c-1', causationId: 'e-0' });
  });
});
