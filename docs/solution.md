# Solution document (in progress)

## Scenario status

| Scenario | State |
|---|---|
| 1 Payment timeout and duplicate callback | passes: test and runner |
| 2 Allocation of 9 lakh applicants | passes: test (20,000) and runner (900,000, about 25 s per run on an 8-core laptop) |
| 4 Admit cards, worker killed halfway | passes: test and runner (5,000 cards, 82 per second with 2 workers on an 8-core laptop, so about 3 hours for 9 lakh) |
| 5 Photo change | test passes; no runner scenario yet |
| 7 Broken and repeated uploads | passes: test and runner |
| 10 Revised key | passes: test and runner |
| 11 Crash while re-scoring | passes: runner (3,000 sheets, not 3 lakh) |
| 8 Review queue | partly: covered by a test; no runner scenario |
| 15 Attendance, 16 Corrupt image | partly: core behaviour tested; no runner scenario, no alert beyond an error log |
| 3, 6, 9, 12, 13, 14, 17, 18 | not built (17 has a unit test of event versioning only) |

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
revision with a reason (invariant 9). That is not built, so the key is refused.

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

## Known limitations

- The evaluation service does not check sheets against the list of seated
  candidates, so a candidate who sat but has no uploaded sheet goes unnoticed
  unless attendance says they were present, and that check is not built either.
- Publication only fixes which marks become visible and when. There is no merit
  list, rank or read model yet.
- The staff pages make up demo answer keys and ask the hub simulator for sheets.
  A real key would be uploaded by the examiners.
- The web pages have no automated tests; they were checked by driving them in a
  headless browser on a desktop-sized screen.
- Admit cards are verified by the exam operations service, not yet by a read model
  that survives it being down.
- A card without an uploaded photo shows an empty box.
- Admit card rendering is CPU bound; about 41 cards per second per worker.
- Bulk card runs queue one behind another: a second cohort waits for the first.
  Urgent single cards do not wait.

- Applications confirmed after a run is committed get no seat yet. The closing date
  prevents this because seating cannot be made final until it has passed; payments
  already started before it can still confirm later, which is a small gap.
- No application closing date.
- Nobody verifies identity or phone number; there is no password reset.
- Killing the allocation worker mid-run has not been tested live.
- Payment gateway fault switches have no authentication.
- Sign-in has no attempt limit.
- A disabled staff account keeps working until its token ends, at most one hour,
  because other services cannot see the account table.
- Staff cannot change their own password, and actions are not recorded per person.

## Use of AI

Code, tests and documents were written with Claude Code. Checked by: type check,
tests against real Postgres, RabbitMQ and Redis, property tests of the allocator on
random inputs, and scenario runs against the running system. The shared messaging
skeleton was drafted about 00:30 IST on 5 December, before the 10:00 start.
