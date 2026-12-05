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

const RETRIES = [1_000, 5_000, 30_000, 120_000];

export const queues = {
  examopsApplications: {
    name: 'examops.application-confirmed',
    bindings: [ApplicationConfirmed.type],
    retryDelaysMs: RETRIES,
  },
} satisfies Record<string, QueueDef>;

/** Every process declares all of these when it connects. */
export const topology: QueueDef[] = Object.values(queues);
