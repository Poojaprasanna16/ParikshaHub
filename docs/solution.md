# Solution document (in progress)

## Scenario status

| Scenario | State |
|---|---|
| 1 Payment timeout and duplicate callback | passes: test and runner |
| 2 Allocation of 9 lakh applicants | passes: test (20,000) and runner (900,000, about 25 s per run on an 8-core laptop) |
| 4 Admit cards, worker killed halfway | passes: test and runner (5,000 cards, 82 per second with 2 workers on an 8-core laptop, so about 3 hours for 9 lakh) |
| 5 Photo change | test passes; no runner scenario yet |
| 3, 6 to 18 | not built yet |

## Open questions and what was decided

| Question | Decision | Why, and what was rejected |
|---|---|---|
| Who gets the fee waiver? | SC, ST, PWD | Not stated in the brief. An assumption. |
| What does "by district preference, then application time" mean? | Applicants are taken in application order; each gets their best preference still free. | An earlier applicant is never worse off because of a later one. Rejected: fill everyone's first choice before anyone's second, which lets a late applicant beat an early one. |
| Ground-floor seats | Candidates who need one are placed first. | Otherwise earlier applicants without the need could use them up. |
| All three districts full | Nearest district by district number from the first choice. | The brief gives no map. A real system needs a distance table. |
| Who chooses the shift? | The system: the emptiest centre and shift in the district. | Candidates state districts only. Keeps shifts balanced for normalisation. |
| Scribes | Recorded for the centre; not a seat constraint. | The brief gives no scribe capacity. |
| Not enough seats | The run fails and seats nobody. | A partial seating would silently drop candidates. |

## Decision records

**1. Transactional outbox and inbox.** Database and broker cannot commit
together. Events are stored with the state change and published afterwards;
consumers remember event IDs. Cost: delivery is at least once and slightly delayed.

**2. RabbitMQ.** Per-queue prefetch for back-pressure, delayed retries and
dead-letter queues without extra software. Rejected: Kafka (no per-message retry),
Redis queues (weaker durability for money and marks).

**3. One fee order per applicant.** Makes a double charge impossible as long as the
gateway captures an order only once. That is an assumption about the gateway; a
second capture, if one ever happens, is refunded.

**4. Seat numbers in the database.** Each assignment holds a seat number, unique per
run, centre and shift, and checked against capacity. Overfilling is rejected by the
database even if the allocator has a bug.

**5. An allocation run is one transaction.** A killed worker leaves nothing behind.
Cost: a crash repeats the whole run (about 25 s).

**6. Admit card rows are created before any file.** "What is missing" is then a
query. A card is rendered to a fixed object key and only moves from pending to
ready, so redelivery repeats work without duplicating anything. Urgent cards have
their own queue and consumer. A changed photo revokes the old card and creates the
next version in one transaction.

**7. Versity S3 Gateway as object store.** The MinIO image we first chose could not
be pulled. This one is small and keeps files on a volume.

## Known limitations

- Admit cards are verified by the exam operations service, not yet by a read model
  that survives it being down.
- A card without an uploaded photo shows an empty box.
- Admit card rendering is CPU bound; about 41 cards per second per worker.

- Applications confirmed after a run is committed get no seat yet. Invariant 3 is
  broken for them until incremental allocation exists.
- No application closing date.
- Killing the allocation worker mid-run has not been tested live.
- Simulator fault switches have no authentication.
- Web pages cover only application, payment and allocation. Sign-in has no attempt limit.

## Use of AI

Code, tests and documents were written with Claude Code. Checked by: type check,
tests against real Postgres, RabbitMQ and Redis, property tests of the allocator on
random inputs, and scenario runs against the running system. The shared messaging
skeleton was drafted about 00:30 IST on 5 December, before the 10:00 start.
