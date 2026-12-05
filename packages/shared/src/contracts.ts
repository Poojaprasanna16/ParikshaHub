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

/** A slice of a bulk admit card run, by card sequence number. */
export const AdmitCardChunk = defineEvent({
  type: 'admit-card.chunk-requested',
  version: 1,
  schema: z.object({ cohort: z.string(), fromSeq: z.number().int(), toSeq: z.number().int() }),
});

/** One card that must not wait behind a bulk run. */
export const AdmitCardUrgent = defineEvent({
  type: 'admit-card.urgent-requested',
  version: 1,
  schema: z.object({ cardId: z.uuid() }),
});

export const SheetReceived = defineEvent({
  type: 'sheet.received',
  version: 1,
  schema: z.object({ examId: z.string(), sha256: z.string() }),
});

export const ScoreChunk = defineEvent({
  type: 'score.chunk-requested',
  version: 1,
  schema: z.object({ examId: z.string(), keyVersion: z.number().int(), fromSeq: z.number().int(), toSeq: z.number().int() }),
});

export const NormalisationRequested = defineEvent({
  type: 'normalisation.requested',
  version: 1,
  schema: z.object({ examId: z.string(), keyVersion: z.number().int() }),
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
  examopsCommitted: {
    name: 'examops.allocation-committed',
    bindings: [AllocationCommitted.type],
    retryDelaysMs: RETRIES,
  },
  // Separate queues, each with its own consumer: urgent work never queues behind bulk.
  admitCardsBulk: { name: 'examops.admit-cards.bulk', bindings: [AdmitCardChunk.type], retryDelaysMs: RETRIES },
  admitCardsUrgent: { name: 'examops.admit-cards.urgent', bindings: [AdmitCardUrgent.type], retryDelaysMs: RETRIES },
  evaluationApplications: {
    name: 'evaluation.application-confirmed',
    bindings: [ApplicationConfirmed.type],
    retryDelaysMs: RETRIES,
  },
  sheetImages: { name: 'evaluation.sheet-images', bindings: [SheetReceived.type], retryDelaysMs: RETRIES },
  scoreChunks: { name: 'evaluation.score-chunks', bindings: [ScoreChunk.type], retryDelaysMs: RETRIES },
  normalisation: { name: 'evaluation.normalisation', bindings: [NormalisationRequested.type], retryDelaysMs: RETRIES },
} satisfies Record<string, QueueDef>;

/** Every process declares all of these when it connects. */
export const topology: QueueDef[] = Object.values(queues);
