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
    /** Added later and optional, so consumers on the old shape keep working (see docs/events.md). */
    phone: z.string().optional(),
    email: z.string().optional(),
  }),
});

/** An account was created. Notification mails the person their application number. */
export const AccountRegistered = defineEvent({
  type: 'account.registered',
  version: 1,
  schema: z.object({ applicantId: z.uuid(), applicationNo: z.string(), name: z.string(), email: z.string(), phone: z.string().optional() }),
});

/** A final admit card (not a trial) is ready to download. A new photo or seat gives a new version. */
export const AdmitCardReady = defineEvent({
  type: 'admit-card.ready',
  version: 1,
  schema: z.object({ applicantId: z.uuid(), applicationNo: z.string(), cardId: z.uuid(), version: z.number().int() }),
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

/** A candidate's seat moved (for example because a centre cancelled). Their old admit card is no longer valid. */
export const SeatChanged = defineEvent({
  type: 'seat.changed',
  version: 1,
  schema: z.object({
    applicantId: z.uuid(),
    applicationNo: z.string(),
    /** Counts this candidate's seat changes, so each change is told once. */
    change: z.number().int(),
    centreId: z.number().int(),
    centreName: z.string(),
    shift: z.number().int(),
    shiftTime: z.string(),
    seatNo: z.number().int(),
    reason: z.string(),
  }),
});

/** Evaluation asks its worker to send one result revision to the results and notification services. */
export const ResultPublishRequested = defineEvent({
  type: 'result.publish-requested',
  version: 1,
  schema: z.object({ examId: z.string(), revision: z.number().int() }),
});

const resultRow = z.object({
  applicationNo: z.string(),
  rank: z.number().int(),
  normalised: z.number(),
  raw: z.number(),
  correct: z.number().int(),
  wrong: z.number().int(),
  shift: z.number().int(),
  imageSha256: z.string(),
});
export type ResultRow = z.infer<typeof resultRow>;

/** A slice of one revision's merit list. Slices may arrive in any order and more than once. */
export const ResultRows = defineEvent({
  type: 'result.rows',
  version: 1,
  schema: z.object({ examId: z.string(), revision: z.number().int(), chunk: z.number().int(), rows: z.array(resultRow) }),
});

/** Every slice of a revision has been sent. The revision is complete once this many rows have arrived. */
export const ResultRevisionReady = defineEvent({
  type: 'result.revision-ready',
  version: 1,
  schema: z.object({
    examId: z.string(),
    revision: z.number().int(),
    count: z.number().int(),
    publishAt: z.iso.datetime(),
    reason: z.string(),
    keyVersion: z.number().int(),
    normalisationVersion: z.number().int(),
    hash: z.string(),
  }),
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
  resultPublish: { name: 'evaluation.result-publish', bindings: [ResultPublishRequested.type], retryDelaysMs: RETRIES },
  resultsApplicants: { name: 'results.application-confirmed', bindings: [ApplicationConfirmed.type], retryDelaysMs: RETRIES },
  resultsRows: { name: 'results.rows', bindings: [ResultRows.type, ResultRevisionReady.type], retryDelaysMs: RETRIES },
  notificationContacts: { name: 'notification.application-confirmed', bindings: [ApplicationConfirmed.type], retryDelaysMs: RETRIES },
  notificationAccounts: { name: 'notification.accounts', bindings: [AccountRegistered.type], retryDelaysMs: RETRIES },
  notificationCards: { name: 'notification.admit-cards', bindings: [AdmitCardReady.type], retryDelaysMs: RETRIES },
  notificationSeats: { name: 'notification.seat-changes', bindings: [SeatChanged.type], retryDelaysMs: RETRIES },
  notificationRows: { name: 'notification.rows', bindings: [ResultRows.type, ResultRevisionReady.type], retryDelaysMs: RETRIES },
} satisfies Record<string, QueueDef>;

/** Every process declares all of these when it connects. */
export const topology: QueueDef[] = Object.values(queues);
