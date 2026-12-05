// Events that cross service boundaries, and the queues that receive them.
import { z } from 'zod';
import type { QueueDef } from './bus';
import { defineEvent } from './events';

/** An application is complete: fee paid or waived. */
export const ApplicationConfirmed = defineEvent({
  type: 'application.confirmed',
  version: 1,
  schema: z.object({
    applicantId: z.uuid(),
    applicationNo: z.string(),
    name: z.string(),
    dateOfBirth: z.iso.date(),
    appliedAt: z.iso.datetime(),
    districtPreferences: z.array(z.number().int()).length(3),
    needsGroundFloor: z.boolean(),
    needsScribe: z.boolean(),
  }),
});

/** Work order for the allocation worker. */
export const AllocationRequested = defineEvent({
  type: 'allocation.requested',
  version: 1,
  schema: z.object({ runId: z.uuid() }),
});

/** One allocation run is now the official seating. */
export const AllocationCommitted = defineEvent({
  type: 'allocation.committed',
  version: 1,
  schema: z.object({ runId: z.uuid(), cohort: z.string() }),
});

const RETRIES = [1_000, 5_000, 30_000, 120_000];

export const queues = {
  examopsApplications: {
    name: 'examops.application-confirmed',
    bindings: [ApplicationConfirmed.type],
    retryDelaysMs: RETRIES,
  },
  examopsAllocation: {
    name: 'examops.allocation-requested',
    bindings: [AllocationRequested.type],
    retryDelaysMs: RETRIES,
  },
} satisfies Record<string, QueueDef>;

/** Every process declares all of these when it connects. */
export const topology: QueueDef[] = Object.values(queues);
