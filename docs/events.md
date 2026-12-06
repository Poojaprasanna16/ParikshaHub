# Events and queues

All events go through one RabbitMQ topic exchange. Definitions live in
[packages/shared/src/contracts.ts](../packages/shared/src/contracts.ts); the sending
and receiving machinery is in `packages/shared/src` (`outbox`, `inbox`, `bus`).

## How delivery works

- **Producer:** the event is written to the producer's `outbox` table in the same
  database transaction as the state change. A relay process publishes it to the
  exchange and marks it sent. Delivery is therefore **at least once**, and slightly
  delayed.
- **Consumer:** each queue belongs to one service. The handler runs inside
  `handleOnce`, which records the event ID in the consumer's `inbox` table in the
  same transaction as its own changes. A repeated event is acknowledged and ignored.
- **Envelope:** `{ id, type, version, occurredAt, correlationId, causationId, payload }`. `id` is the
  deduplication key. `correlationId` is carried unchanged from the request that started the
  work, and appears in every log line.
- **Retries:** a failing message goes to a delay queue and returns after
  1 s, 5 s, 30 s, then 120 s. After the fourth retry it goes to the queue's
  dead-letter queue (`<queue>.dlq`) and stays there for a person to look at. A message that cannot be parsed
  is dead-lettered at once (retrying would never help).
- **Ordering:** not guaranteed. Every consumer is written so that order does not
  matter (for example result rows may arrive before or after "revision ready").

## Versions

Each event carries `version`. All are version 1 today. The rule is **add optional
fields only**: `application.confirmed` gained an optional `phone` while the
allocation and scoring consumers kept working unchanged
(see `packages/shared/test/` for the check). A change that cannot be optional
becomes `version: 2` with a new type suffix; consumers of the old one are
migrated first, then the producer sends both until the old queue is empty.
A consumer does not guess at a version it does not know: the payload is checked against its schema, and a message that fails the check goes through the same retry and dead-letter path.

## Events

| Event type | Producer | Payload | Purpose |
|---|---|---|---|
| `application.confirmed` v1 | application | applicantId, applicationNo, name, dateOfBirth, appliedAt, districtPreferences[3], needsGroundFloor, needsScribe, phone?, email? | Fee paid or waived. Starts everything downstream. |
| `account.registered` v1 | application | applicantId, applicationNo, name, email, phone? | An account was created. Notification mails the application number. Saved with the account in one transaction. |
| `admit-card.ready` v1 | examops | applicantId, applicationNo, cardId, version | A final card (not trial, not a test group) became ready. A new photo or seat gives a new version and a new mail. |
| `allocation.requested` v1 | examops | runId | Work order for the allocation worker. |
| `allocation.committed` v1 | examops | runId, cohort | A run became official seating. Triggers card creation. |
| `admit-card.chunk-requested` v1 | examops | cohort, fromSeq, toSeq | A slice of a bulk card run. |
| `admit-card.urgent-requested` v1 | examops | cardId | One card (photo change, seat change) that must not wait behind a bulk run. |
| `sheet.received` v1 | evaluation | examId, sha256 | An answer-sheet image was stored and must be read. |
| `score.chunk-requested` v1 | evaluation | examId, keyVersion, fromSeq, toSeq | A slice of a scoring run for one key version. |
| `normalisation.requested` v1 | evaluation | examId, keyVersion | Scoring finished; normalise. |
| `seat.changed` v1 | examops | applicantId, applicationNo, change, centreId, centreName, shift, shiftTime, seatNo, reason | A candidate's seat moved (centre cancelled). `change` counts that candidate's moves, so each is told once. |
| `result.publish-requested` v1 | evaluation | examId, revision | Evaluation's own worker should send one revision out. |
| `result.rows` v1 | evaluation | examId, revision, chunk, rows[≤1000] (applicationNo, rank, normalised, raw, correct, wrong, shift, imageSha256) | One slice of a merit list. May repeat, may arrive in any order. |
| `result.revision-ready` v1 | evaluation | examId, revision, count, publishAt, reason, keyVersion, normalisationVersion, hash | Every slice has been sent. A revision is complete once `count` rows are held. |

## Queues

| Queue | Bound to | Consumer | Retry / dead letter | Notes |
|---|---|---|---|---|
| `examops.application-confirmed` | application.confirmed | examops | standard (1/5/30/120 s, then `.dlq`) | Adds the candidate to the roster. |
| `examops.allocation-requested` | allocation.requested | examops allocation worker | standard | One run = one transaction; a killed worker repeats the whole run. |
| `examops.allocation-committed` | allocation.committed | examops | standard | Creates card rows, then chunk events. |
| `examops.admit-cards.bulk` | admit-card.chunk-requested | examops card worker (scalable) | standard | CPU bound, about 41 cards/s per worker. |
| `examops.admit-cards.urgent` | admit-card.urgent-requested | examops urgent worker | standard | Own consumer so it never waits behind bulk. |
| `evaluation.application-confirmed` | application.confirmed | evaluation | standard | Stores date of birth for rank ties. |
| `evaluation.sheet-images` | sheet.received | evaluation reader | standard | A corrupt image raises an alert, not a retry loop. |
| `evaluation.score-chunks` | score.chunk-requested | evaluation scorer (scalable) | standard | Safe to repeat: scores are keyed by key version. |
| `evaluation.normalisation` | normalisation.requested | evaluation | standard | |
| `evaluation.result-publish` | result.publish-requested | evaluation | standard | Sends slices of 1000 rows. |
| `results.application-confirmed` | application.confirmed | results | standard | Applicant names for the results read model. |
| `results.rows` | result.rows, result.revision-ready | results | standard | Builds the read model; serves with scoring down. |
| `notification.application-confirmed` | application.confirmed | notification | standard | Stores phone numbers. |
| `notification.accounts` | account.registered | notification | standard | Stores the contact, mails the application number. |
| `notification.admit-cards` | admit-card.ready | notification | standard | Mails where to download the card. People with no email are skipped, not retried. |
| `notification.seat-changes` | seat.changed | notification | standard | One notice per (candidate, change). |
| `notification.rows` | result.rows, result.revision-ready | notification worker (scalable) | standard | Plans notices, picks department selections. |

Dead-letter queues can be inspected in the RabbitMQ console (http://localhost:15672,
`pariksha` / `pariksha`). Moving a message back to its main queue replays it; the
inbox makes replay safe.

## Not through the broker

- **SMS and WhatsApp:** the notification worker calls the vendor over HTTP. Each
  call carries the idempotency key `<notificationId>:<channel>`, so a retry or a lost
  answer cannot send two messages. A `(notification, channel)` primary key prevents
  a second row. SMS is capped at 100 per second by a Redis counter; the overflow,
  and any SMS the vendor never confirms (5 s), goes to WhatsApp (confirmation wait
  15 s) and finally to the in-app notice. Notices stuck in `sending` for over 5 s are
  re-examined by the reconciler.
- **Email:** the notification service calls the mail vendor (`POST /email/send`, key `email:<applicant>:<kind>:<ref>`). The vendor is called before the event is recorded as handled, so a vendor failure retries through the queue, and a repeat sends nothing new (the vendor honours the key; `emails` has a unique `(applicant, kind, ref)`). Kinds: `application-number`, `admit-card` (ref = card version). The simulator keeps mails in memory: `GET http://localhost:4003/mail?to=<address>`.
- **Department notices:** HTTP POST to `/department/<code>/notify` (the vendor
  simulator stands in for 40 departments). Failed calls retry with backoff, capped
  at 15 minutes in production and 8 seconds in the demo
  (`DEPT_MAX_BACKOFF_MS`). The notice for revision *n* > 1 lists only the
  candidates that changed.

## How a department verifies a notification

Every notice body is JSON. Two headers come with it:

- `x-notice-id`: the same on every retry. Ignore a notice you have seen.
- `x-signature`: hex HMAC-SHA256 of the **exact bytes of the body**.

The key is per department: `HMAC-SHA256(DEPARTMENT_SECRET, "department:<n>")` where
`<n>` is the department number in decimal; the result is hex. The board gives each department its key
once, out of band. To verify: compute the HMAC over the raw body (before
parsing), compare in constant time, reject on mismatch. Because the key differs per
department, one department's key cannot forge another's notice. See
`services/notification/src/departments.ts` (`departmentKey`) and the vendor
simulator's `/department/:code/notify` for a working check.
