# Operations: admit-card release and result day

Numbers marked **measured** come from runs on one 8-core laptop with everything in
Docker (so database, broker and workers compete for the same CPUs). Numbers marked
**estimate** are arithmetic from measured ones, or a plain guess, and say so.
Nothing here was measured at 9 lakh candidates end to end except seat allocation.

## What happens at each moment

| Moment | Load | Where it lands |
|---|---|---|
| Admit-card release | 9 lakh cards to render, then up to 9 lakh candidates downloading | card workers (CPU), object store, examops API |
| Result day, publication time | 9 lakh candidates looking up a rank in the first minutes; 9 lakh notices to send; 3,200 department selections | results service, notification workers, SMS vendor |

## Admit-card release

- **Measured:** 5,000 cards at 82 cards/s with 2 workers (about 41 per worker),
  worker killed halfway, no card lost or duplicated (scenario 4).
- **Estimate:** 9 lakh cards = 900,000 / 82 = about 11,000 s = **3 hours with 2
  workers**; about 37 minutes with 10 (rendering is CPU bound and workers share
  nothing, so it should scale roughly linearly until the database or object store
  is the limit; not measured).
- **What scales:** `docker compose up -d --scale admit-card-worker=N`. Cards are
  cut into slices, so more workers just take more slices.
- **What breaks first:** card CPU. Then the object store write rate. The database
  is not the limit: each card is one small update.
- **Queues drain** because each slice is acknowledged only after its cards are
  stored; a killed worker's slice returns to the queue and is redone, and a card
  already stored is skipped. Urgent cards (photo change, seat change) have their own
  queue and worker, so they do not wait behind a bulk run.
- **Release the cards in waves** (by district) rather than all at once, so
  candidates start downloading while rendering continues.
- **Money and marks correct:** no money moves here. Seats are fixed before cards
  exist; a card cannot be made unless the application window has closed.

## Result day

### Lookups (measured, `scenario load-results`)

One results container, 300 candidates, real sign-in checked on every call, 8 s per step:

| Callers | Cached: req/s | p50 ms | p95 ms | p99 ms | Errors |
|---:|---:|---:|---:|---:|---:|
| 10 | 353 | 24 | 59 | 88 | 0 |
| 50 | 1,123 | 41 | 75 | 111 | 0 |
| 100 | 1,329 | 68 | 121 | 258 | 0 |
| 200 | 1,412 | 130 | 223 | 281 | 0 |
| 400 | 1,298 | 249 | 611 | 971 | 0 |

| Callers | Database only: req/s | p50 ms | p95 ms | p99 ms | Errors |
|---:|---:|---:|---:|---:|---:|
| 10 | 725 | 12 | 26 | 40 | 0 |
| 50 | 753 | 57 | 127 | 183 | 0 |
| 100 | 820 | 106 | 202 | 241 | 0 |
| 200 | 884 | 192 | 425 | 546 | 0 |
| 400 | 736 | 502 | 806 | 883 | 0 |

(The first cached step includes warm-up. The load generator shares the laptop, so a
real server would do better.)

Reading it: one container tops out near **1,400 lookups per second**; past about
100 callers more callers only add waiting time. The cache helps by about 1.7x. The
database-only path still answers over 700/s, which matters because it is what
survives if Redis is lost.

- **Estimate:** if 9 lakh candidates look within the first 10 minutes, that is 1,500
  per second on average and perhaps 3 times that at the peak: **about 4,500/s, so 4
  to 6 results containers** behind the load balancer, plus a read replica for the
  database path. Replicas share nothing but the database and Redis.
- **Scoring can be down.** The results service holds its own copy of every published
  row, fed by events. Scenario 12 stops the scoring service and lookups still work.
  A lookup before the publication time answers "not published", from the server clock.
- **What breaks first:** (1) results CPU, fixed by adding containers; (2) Postgres
  connections, so use a pooler before adding more than about 6 containers; (3) the
  sign-in check, which is local HMAC and cheap.

### Notifications

- SMS vendor limit: **100 per second** (the brief). 9 lakh SMS at 100/s = 9,000 s =
  **2.5 hours**. So SMS cannot carry everyone quickly. Plan: the first 100/s go by
  SMS, the overflow goes to WhatsApp (not limited in the simulator), and
  everyone also has the in-app notice the moment the result is published. Scenario
  13 shows each person getting exactly one channel's message, none twice, with the
  vendor dropping 2% of SMS silently and the reconciler re-sending on another channel.
- **Estimate:** a real WhatsApp provider also has a limit; ask the vendor before
  result day.
- **What scales:** `docker compose up -d --scale notification-worker=3`. The rate
  limit is held in Redis, so three workers still send at most 100 SMS per second
  combined (a fixed one-second window, so a burst at a window edge can reach about
  twice the limit for an instant; a sliding window would fix that).
- **Duplicates:** impossible by key: `(notification, channel)` is a primary key, and
  the vendor ignores a repeated idempotency key.
- **Departments:** the top 3,200 by rank are allocated across 40 departments and each
  gets a signed notice. A department that is down is retried with backoff up to 15
  minutes; the others are not held up (scenario 13).

### Queues drain

| Queue | Fills when | Drains by |
|---|---|---|
| `results.rows` | revision published (900 slices of 1,000) | results consumer, any number |
| `notification.rows` | same | notification workers |
| `evaluation.score-chunks` | key revised and re-scored | scorers |
| `*.dlq` | a message failed 5 times | **never on its own**: alert, then a person |

Retries wait 1, 5, 30, 120 s. A slow consumer makes a queue grow, never lose messages.

### Money and marks stay correct

- Marks are never edited. A corrected result is a new numbered revision with a reason;
  the old revision stays and the candidate sees both (scenario 14).
- A revision becomes visible only when all its rows have arrived (`received >= expected`)
  **and** the publication time has passed.
- Fees: one order per applicant; the refund for an upheld objection is keyed by the
  gateway payment id, so it is paid once even if the decision is sent twice (scenario 9).

## Monitoring and alerts

What exists today: `/health` on every service, structured logs with a trace id,
RabbitMQ console (queue depth, dead letters), `GET /admin/exams/:id/alerts` for
corrupt or conflicting images, `GET /admin/exams/:id/revisions/:n/summary` for
notification progress by channel. There is **no Prometheus or pager wired up**.

What a real deployment should alert on (thresholds are suggestions, not measured):

| Alert | Why |
|---|---|
| any message in a `*.dlq` queue | something failed 5 times; a person must look |
| `results.rows` or `notification.rows` depth rising for 5 minutes | consumers too few or stuck |
| results p95 over 500 ms or any 5xx rate over 1% | add containers |
| SMS delivered/confirmed below 95% | vendor trouble; shift to WhatsApp |
| notifications stuck in `sending` over 1 minute | reconciler not running |
| department notice failing past 15 minutes | call the department |
| outbox rows older than 1 minute | relay stopped; events are not leaving |
| open image alerts | a candidate's sheet may be unscored |

## Rough monthly cost (estimate, 2026 prices, India region, on demand)

Only needed around the peak weeks; most of the month the system is small.

| Item | Peak-week sizing | About per month |
|---|---|---|
| Results: 6 small containers | 6 x 2 vCPU | ₹15,000 |
| Card and scoring workers: 10 compute-heavy | 10 x 4 vCPU, 2 days | ₹10,000 |
| Postgres, managed, 1 primary + 1 replica | 8 vCPU, 32 GB | ₹45,000 |
| RabbitMQ, managed | 3 nodes | ₹20,000 |
| Redis, managed | 2 GB | ₹5,000 |
| Object store: 9 lakh cards (about 100 kB) + 18 lakh images | about 300 GB | ₹1,000 |
| SMS: 9 lakh | about ₹0.15 each | ₹1,35,000 |
| WhatsApp: remainder | about ₹0.50 each | ₹2,00,000 worst case |
| **Total** | | **about ₹4 to 5 lakh in a result month**; SMS and WhatsApp are most of it |

The message price is a guess; the real contract decides it.

## What was not done

- 9 lakh end-to-end rehearsals of cards and notices (measured at 300 to 5,000).
- Sliding-window rate limiter; a read replica; a connection pooler.
- No tracing backend: trace ids are in logs and events, nothing collects them.
