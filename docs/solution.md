# Solution document

Fictional board, simulated vendors, made-up data. Runs locally with Docker; there is no
live deployment (the organisers said none is needed). See [README](../README.md) for commands,
[events](events.md), [operations](operations.md), [openapi](openapi.yaml).

## Architecture

```
 Browser --> nginx :8000 --> application   (accounts, fees, objections)   --- own DB
                         --> examops       (seats, admit cards, centre cancel) --- own DB + object store
                         --> evaluation    (sheets, keys, scoring, revisions)  --- own DB + object store
                         --> results       (read model, rank lookups)          --- own DB + Redis cache
             notification  (SMS > WhatsApp > in-app, departments)             --- own DB
 Simulators: gateway :4001, scanning hub :4002, vendors :4003 (SMS, WhatsApp, 40 departments)

 application --application.confirmed--> examops, evaluation, results, notification
 examops     --allocation.*, admit-card.*, seat.changed--> examops workers, notification
 evaluation  --sheet.received, score.chunk, normalisation, result.publish--> evaluation workers
 evaluation  --result.rows, result.revision-ready--> results, notification   (broker: RabbitMQ)
 Every producer: outbox table + relay.  Every consumer: inbox table (dedupe).  Redis: clock, faults, cache, rate limit.
```

**Boundaries.** Each service owns its database and login; none reads another's tables.
Services talk by events, except two reads over HTTP (examops asks application whether the
window is closed; notification talks to vendors). **Workers** (allocation, admit-card,
evaluation, payment-reconciler, notification) are separate containers from the APIs so they
scale and fail on their own. The results service stays up when evaluation is stopped because it holds its
own copy of published rows.

## Scenario status

Passing means: the runner prints all checks green and the invariant check after it is clean.

| Scenario | State |
|---|---|
| 1 Payment timeout and duplicate callback | passes: test and runner |
| 2 Allocation of 9 lakh applicants | passes: test (20,000) and runner (900,000, about 25 s per run on an 8-core laptop) |
| 3 Centre cancelled | passes: runner. Scaled down: 262 candidates moved, not 900; others untouched; cards reissued; one notice each |
| 4 Admit cards, worker killed halfway | passes: test and runner (5,000 cards, 82 per second with 2 workers, so about 3 hours for 9 lakh) |
| 5 Photo change | passes: runner and test |
| 7 Broken and repeated uploads | passes: test and runner |
| 9 Answer key objections | passes: runner. Fee ₹100 charged once, refund once per payment |
| 10 Revised key | passes: test and runner |
| 11 Crash while re-scoring | passes: runner (3,000 sheets, not 3 lakh) |
| 12 Result day, scoring down | passes: runner (300 candidates). Lookups load-tested: [operations](operations.md) |
| 13 Notifications | passes: runner. SMS limit, 2% silent drops, WhatsApp fallback, no duplicates, a department down |
| 14 Corrected result | passes: runner. New numbered revision with reason; old one kept; only changes sent to departments |
| 16 Corrupt or conflicting image | passes: runner. Alert raised; sheet not silently scored |
| 8 Review queue | partly: covered by a test; no runner scenario |
| 15 Attendance | partly: core behaviour tested; no runner scenario |
| 17 Event versions | partly: unit test; optional `phone` field added to `application.confirmed` without breaking consumers |
| 6 Download under load, 18 Merit list rebuild | not built |

Invariants 2 to 4 are also checked under random action sequences
(`services/evaluation/test/random-sequences.test.ts`, 40 runs of up to 20 actions).
The brief's own invariant list is checked by `scenarios/src/invariants.ts` after each run.

## Requirements derived from the brief

The brief gives complaints and constraints, not requirements. These are the ones I derived and how each is met.

| Source | Requirement | How it is met |
|---|---|---|
| Last year: double charge; Finance | one fee per applicant, one refund per upheld objection | one fee order per applicant (unique), one row lock for every callback and status answer; refunds keyed per payment |
| Last year: overfilled centres; Controller | never more candidates than seats; same data gives same allocation; ground floor and scribe needs met | seat numbers unique per centre and shift in the database; deterministic ordering (preference, then application time); one allocation run is one transaction |
| Centre cancels | move only that centre's candidates, reissue cards, invalidate old ones, notify once | in-place seat update, `seat.changed` with a per-candidate change counter |
| Last year: old photo | a photo change regenerates only that card, ahead of bulk | separate urgent queue and consumer; card versions, older versions show invalid in the QR check |
| Scanning agency | lost, repeated or broken uploads never lose or double-score a sheet | images identified by content hash; resumable chunk uploads; corrupt or conflicting images alert and wait, nothing behind them blocks |
| Subject experts | provisional key, revised key, two correct answers, dropped question | keys are versioned data; scores stored per key version, never overwritten |
| Last year: key on two shifts only | publish only when every sheet is scored on the final key | publication blockers: not uploaded, not read, corrupt, conflicts, awaiting review, unscored |
| Chairman | no early result, exact minute, corrections visible and explained | clock-driven publish time; every correction is a numbered revision with a reason, history kept |
| IT cell: result-day load, SMS limits | lookups survive peak and scoring outage; every candidate reached once | read model with cache in the results service; SMS then WhatsApp then in-app, one row per (notice, channel) |
| Departments | signed notices, nothing missed while their server is down | HMAC per department, retry with backoff, an outbox of unsent changes |
| Helpdesk | where is my card, why did my marks change | card status page; per-question explanation of changes between key versions |

## Open questions and what was decided

| Question | Decision | Why, and what was rejected |
|---|---|---|
| Who gets the fee waiver? | SC, ST, PWD | Not stated in the brief. An assumption. |
| What does "by district preference, then application time" mean? | Applicants are taken in application order; each gets their best preference still free. | An earlier applicant is never worse off because of a later one. Rejected: fill everyone's first choice before anyone's second, which lets a late applicant beat an early one. |
| Ground-floor seats | Candidates who need one are placed first. | Otherwise earlier applicants without the need could use them up. |
| All three districts full | Nearest district by district number from the first choice. | The brief gives no map. A real system needs a distance table. |
| Who chooses the shift? | The system: the emptiest centre and shift in the district. | Candidates state districts only. Keeps shifts balanced for normalisation. |
| Scribes | Recorded for the centre; not a seat constraint. | The brief gives no scribe capacity. |
| Does scoring wait for unreadable sheets? | Scoring does not; normalisation does. | The mean and deviation depend on every sheet, so normalising without them would give wrong marks. |
| Two different images for one candidate | Neither replaces the other; staff must dismiss one. | The system cannot know which is true. |
| Two bubbles filled | Counted as a wrong answer. | Usual OMR practice; an assumption. |
| A shift where all raw marks are equal | Normalised mark is the overall mean. | The formula would divide by zero. |
| Standard deviation | Population, not sample. | The whole population is marked. |
| Not enough seats | The run fails and seats nobody. | A partial seating would silently drop candidates. |
| What are the "posts" and departments? | 3,200 posts across 40 departments; the top 3,200 by rank are dealt out round-robin. | The brief gives no allocation rule. An assumption; configurable (`SELECT_POSTS`, `SELECT_DEPARTMENTS`). |
| Rank ties | Higher normalised marks, then fewer wrong answers, then older candidate. | The brief gives no tie rule. |
| One SMS limit, 9 lakh people | First 100/s by SMS, overflow by WhatsApp, in-app for everyone. | 9 lakh at 100/s takes 2.5 hours. |
| Objection fee and window | ₹100 per question through the normal payment orders; no deadline tied to the provisional key. | The brief gives neither. Limitation. |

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

**8. One answer key version covers all three shifts.** A revision cannot be
applied to some shifts and not others, which is what went wrong last year.

**9. Marks are never overwritten.** Scores are stored per key version and
normalised marks per normalisation version, so every mark traces to an image, a key
and a normalisation, and a change can be explained question by question.

**10. Images are identified by content hash.** A repeated batch from any hub adds
nothing. A hub lists its files first, which also tells the system what is missing.

**11. The answer sheet is a simulated image.** A small greyscale bitmap with
bubbles; the candidate number and shift are text in the file header, standing in
for a barcode. Reading it is real pixel work, but far simpler than real OMR.

**12. Ant Design and Recharts for the web pages.** Ready tables, forms and charts
keep the time on the backend. Ant Design is imported only in `web/src/components/ui`
(the theme file takes its type), Recharts only in `components/charts`, and colours
are defined once in `theme.css`. Pages refresh by polling, which is enough for
this and needs no extra server part. Cost: a large script (about 520 kB gzipped),
which should be split before result day.

**13. No answer key after publication.** Changing published marks needs a numbered
revision with a reason (invariant 9), so a new key is refused; use a revision (decision 20).

**14. Register first, apply second.** An account holds the person's details; the
exam choices are added later, once. The application time used for seat order is the
time of applying, not of registering.

**15. The Aadhaar number is never stored.** Only a keyed hash is kept, to stop a
second account. The format is checked (12 digits, not starting 0 or 1), nothing
more. The site asks for a made-up number, because it must hold no real personal data.
Candidates must be 18 or older, which is an assumption.

**16. One administrator in the pages; departments only in the API.** The pages are
built for one administrator with full access, to keep the demo clear. The server
still checks a permission table (packages/shared/src/auth.ts) on every staff route,
and the administrator can create department accounts through the API
(POST /admin/staff). Evaluation cannot publish results and Publication cannot change
keys. The brief does not list roles, so this is our choice.

**17. One closing date.** The administrator sets it; after it nobody can register,
apply or start a payment. Signing in, admit cards and a payment already started
(the reconciler still settles it) carry on. No date means open. Seating is meant to
be run after it, but the system only warns: examops and application have separate
databases, so examops cannot check the date.

**18. Admit cards wait for the last date.** For real applicants the seating service
asks the application service whether the window has closed, and refuses to make
cards, trial or final, until it has. If it cannot find out, it refuses. Made-up
test groups are exempt. Trial cards sit in their own group. A candidate with no real card sees their trial card, marked TRIAL on the page and
in the PDF; its QR code says "not valid", and discarding withdraws it; their
PDF files stay in storage unreferenced, as the storage layer has no delete.

**19. A read model for results.** Evaluation sends merit lists as slices of 1,000 rows plus one
"ready" event; the results service builds its own tables and answers lookups, so a scoring outage
does not stop candidates seeing results. A revision is shown only when all rows have arrived and
the publication time has passed. Cost: the data is stored twice. Lookups use a 1 s in-process
pointer and a 300 s Redis cache; revisions are never edited, only added.

**20. Result revisions, not edits.** A correction is a new numbered revision with a reason. The old
rows stay, the candidate sees the history, departments receive only what changed.

**21. Notifications: one row per (notice, channel).** The primary key makes a duplicate impossible;
the vendor idempotency key is `<notice>:<channel>`. A reconciler re-examines notices stuck in
sending or never confirmed, and moves them to the next channel. Rate limiting is a fixed one-second
window in Redis (can briefly allow nearly double at a window edge).

**22. Signed department notices.** Each department has its own HMAC key derived from one secret, and
every retry has the same notice id (see [events](events.md)).

**23. Objections.** Deciding a question upholds or rejects every objection filed against it. A refund
row is keyed by the gateway payment id, so it cannot be paid twice.

**24. Centre cancellation updates seats in place.** Only that centre's candidates move, each change is
recorded, cards are reissued through the urgent queue, and one `seat.changed` event per change tells
the candidate once.

**25. Email.** Registration asks for an email address. The account and an `account.registered` event are
saved together, and the notification service mails the application number. A final admit card (and each
reissue) emits `admit-card.ready`, which becomes a mail saying where to download it. Mails are idempotent by
key, so redelivered events send nothing new. Real mail is simulated: the vendor simulator keeps mails and shows
them at `http://localhost:4003/mail?to=<address>`. The mail has a download link, not the PDF attached.
Accounts made before email was asked have none and get no mail. The address is not verified.

## Known bugs and limitations

- Scenarios run at reduced size (300 to 5,000 candidates) except seat allocation (9 lakh). Larger sizes are estimates (see operations).
- Departments, posts and the allocation rule are assumptions.
- Merit list is built in memory in one query; fine for 9 lakh rows on this laptop, not tested beyond.
- Rate limiter is a fixed window.
- No tracing backend: correlation ids are in logs and events only.
- Staff pages have no screens for revisions, alerts or objections; use the API.
- Running scenarios leaves test applicants in the database. Reset with `docker compose --profile tools down -v`.

- The evaluation service does not check sheets against the list of seated
  candidates, so a candidate who sat but has no uploaded sheet goes unnoticed
  unless attendance says they were present, and that check is not built either.
- The staff pages make up demo answer keys and ask the hub simulator for sheets.
  A real key would be uploaded by the examiners.
- The web pages have no automated tests; they were checked by driving them in a
  headless browser on a desktop-sized screen.
- Admit cards are verified by the exam operations service, not by a read model that survives it being down.
- Admit card rendering is CPU bound; about 41 cards per second per worker.
- Bulk card runs queue one behind another: a second cohort waits for the first.
  Urgent single cards do not wait.

- Applications confirmed after a run is committed get no seat yet. The closing date
  prevents this because seating cannot be made final until it has passed; payments
  already started before it can still confirm later, which is a small gap.
- Nobody verifies identity or phone number; there is no password reset.
- Killing the allocation worker mid-run has not been tested live.
- Payment gateway fault switches have no authentication.
- Sign-in has no attempt limit.
- A disabled staff account keeps working until its token ends, at most one hour,
  because other services cannot see the account table.
- Staff cannot change their own password, and actions are not recorded per person.

## Use of AI

An AI coding assistant was used during development for drafting code, tests and documents. Design decisions, the
conflicts found in the brief and what to build first were chosen by the candidate, and every result reported here
was produced by running it: type check, tests against real Postgres, RabbitMQ and Redis, property tests of the
allocator on random inputs, and scenario runs against the running system. Anything not run is marked as an
estimate or as not built. The shared messaging skeleton (outbox, inbox, retries) was drafted about 00:30 IST on 5 December,
before the 10:00 start; everything else was built after the start.
