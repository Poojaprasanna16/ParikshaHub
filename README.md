# ParikshaHub

Platform for taking a state recruitment exam from application to final selection: fees, seat
allocation, admit cards, answer-sheet scanning, scoring, answer-key objections, result publication and
notifications. Built for the (fictional) Saptagiri State Recruitment Board, around 9 lakh applicants, 450 centres,
3 shifts. Take-home assessment for Algohire Technologies.

- **Run it:** `docker compose up -d --build --wait`, then open http://localhost:8000 (see [Run](#run)).
- **Deployment:** runs locally with Docker only; the organisers confirmed no public URL is needed.
- **Walkthrough video:** _link added at submission_ (script: [docs/video-script.md](docs/video-script.md)).
- **What is built and what is not, scenario by scenario:** [docs/solution.md](docs/solution.md).

## Tech stack

| Area | Choice | Why |
|---|---|---|
| Backend | Node.js 24, Express, TypeScript, Zod | as specified; one shared codebase and image for all services |
| Database | PostgreSQL 17, Drizzle ORM with generated SQL migrations | one database and login per service, so no service can read another's data |
| Broker | RabbitMQ (topic exchange, per-queue delay retries, dead-letter queues) | per-message acknowledgement, easy retry and dead-letter handling |
| Cache and counters | Redis | result cache, SMS rate limit, test clock and fault switches |
| Object storage | Versity S3 gateway (S3-compatible, runs locally) | sheet images and admit-card PDFs stay out of the database |
| Messaging pattern | transactional outbox and inbox in `packages/shared` | state and events never disagree; duplicate or late messages are harmless |
| Frontend | React, Vite, Ant Design, Recharts | plain working screens for applicants and staff |
| Tests | Vitest against real Postgres, RabbitMQ and Redis; property tests with random action sequences | |
| Simulators | payment gateway, scanning hub, SMS, WhatsApp, e-mail, 40 department endpoints | each has switches to inject timeouts, drops and outages |
| Packaging | Docker Compose, nginx in front of the web pages and APIs | one command from a fresh clone |

## Architecture in short

Five services (**application**, **examops**, **evaluation**, **results**, **notification**), each with its own database
and its own workers, talk only through events on RabbitMQ. A producer writes its event to an outbox table in the same
transaction as its state change; a relay publishes it. A consumer records each event ID in an inbox table in the
same transaction as its own changes, so repeats are ignored. Failing messages retry after 1, 5, 30 and 120 seconds, then
wait in a dead-letter queue. Urgent work (a reissued admit card) has its own queue and consumer so it never waits
behind a bulk run. The results service keeps its own copy of published rows, so lookups keep working with scoring
stopped. Full diagram, decision records and the conflicts found in the brief: [docs/solution.md](docs/solution.md).

## Documents

| Document | Contents |
|---|---|
| [docs/solution.md](docs/solution.md) | requirements derived, conflicts and decisions, architecture, scenario table, known limits, use of AI |
| [docs/events.md](docs/events.md) | every event and queue: shapes, versions, producers, consumers, retries; how a department verifies a notice |
| [docs/openapi.yaml](docs/openapi.yaml) | OpenAPI for every public, staff and department endpoint |
| [docs/operations.md](docs/operations.md) | admit-card release and result day, measured numbers, what scales and breaks first, monitoring, cost |
| [docs/video-script.md](docs/video-script.md) | script for the walkthrough video |

## Run

Needs only a container runtime.

```sh
docker compose up -d --build --wait         # start everything
docker compose run --rm test                # type check and tests
docker compose run --rm --no-deps scenario 1 --seed 42  # scenario 1 (payment)
docker compose run --rm --no-deps scenario demo-data    # 10 demo applicants with Indian names (password demo-password)
docker compose run --rm --no-deps scenario 7 --seed 42  # broken and repeated uploads
docker compose run --rm --no-deps scenario 10 --seed 42 # revised answer key
docker compose run --rm --no-deps scenario 11 --seed 42 # scoring worker killed while re-scoring
docker compose run --rm --no-deps scenario 4 --seed 7   # 5,000 cards, kills a worker halfway
docker compose run --rm --no-deps scenario 3 --seed 42  # centre cancelled, only its candidates move
docker compose run --rm --no-deps scenario 5 --seed 42  # photo change
docker compose run --rm --no-deps scenario 9 --seed 42  # answer key objections, fee and refund
docker compose run --rm --no-deps scenario 12 --seed 42 # result day with scoring service stopped
docker compose run --rm --no-deps scenario 13 --seed 42 # notifications: SMS limit, drops, departments
docker compose run --rm --no-deps scenario 14 --seed 42 # corrected result revision
docker compose run --rm --no-deps scenario 16 --seed 42 # corrupt and conflicting images
docker compose run --rm --no-deps scenario load-results # load test of result lookups (numbers in docs/operations.md)
docker compose run --rm --no-deps scenario 2 --seed 42  # scenario 2 (9 lakh; takes about 5 minutes)
docker compose run --rm --no-deps -e SCENARIO_APPLICANTS=50000 scenario 2   # quicker look
docker compose up -d --scale notification-worker=3  # more copies of a worker (also admit-card-worker, evaluation-worker)
docker compose kill payment-reconciler      # stop one component on its own
docker compose --profile tools down -v      # stop and delete data
```

Open **http://localhost:8000** for the web pages.

| Sign in | Details |
|---|---|
| Applicant | register on the page (made-up Aadhaar number), then use the application number and your password |
| Administrator (all staff pages) | `admin` / `admin-demo-password` |
| Demo applicants | after `scenario demo-data`: ten Indian-name accounts, password `demo-password`; the application numbers are printed |

| Service | URL |
|---|---|
| Application API | http://localhost:8080 |
| Exam operations API | http://localhost:8082 |
| Evaluation API | http://localhost:8083 |
| Results API | http://localhost:8084 |
| Notification API | http://localhost:8085 |
| Vendors simulator (SMS, WhatsApp, departments) | http://localhost:4003 |
| Gateway simulator | http://localhost:4001 |
| Scanning hub simulator | http://localhost:4002 |
| RabbitMQ console (`pariksha` / `pariksha`) | http://localhost:15672 |

### Database

PostgreSQL 17, one database and one login per service, named after the project. Names and
passwords come from [.env](.env) (dummy local values; `docker-compose.yml` has the same as
defaults). Host port `55432`, for DBeaver or `psql`:

| Service | Database and user | Password variable in `.env` |
|---|---|---|
| application | `parikshahub_application` | `APPLICATION_DB_PASSWORD` |
| examops | `parikshahub_examops` | `EXAMOPS_DB_PASSWORD` |
| evaluation | `parikshahub_evaluation` | `EVALUATION_DB_PASSWORD` |
| results | `parikshahub_results` | `RESULTS_DB_PASSWORD` |
| notification | `parikshahub_notification` | `NOTIFICATION_DB_PASSWORD` |

Test databases end in `_test`. Change `DB_PREFIX` or a password in `.env`, then
`docker compose --profile tools down -v` and `docker compose up -d --build --wait`: the
databases are created only on an empty data volume (`infra/postgres/init.sh`).

### Emails

Registration asks for an email address. The application number is mailed at once, and an admit card
mail follows when a final card is ready. No real mail is sent: the vendor simulator keeps them.
See them at http://localhost:4003/mail?to=your.address@example.test (or without `?to=` for all).

### A walk through the pages

1. **New user? Register**, then **Apply now**, then **Pay ₹500**.
2. Administrator, **Application window**: set the closing date. Then staff, **Seats and admit cards**: choose real applications, **Run allocation**,
   **Make official**. People who apply after this get no seat yet.
3. Optional: **Generate trial admit cards**, see who got one, **Discard** them.
   Then **Make final**. Both need the last date to have passed.
   Applicant, **Admit card**: upload a photo, download the PDF.
4. Staff, **Scanning and marks**, exam `live`: **Scan sheets**, **Provisional key**,
   resolve what needs a person, **Revised final key**, **Publish marks**.
5. Applicant, **My result**: rank, normalised marks and every revision.

For practice without touching real applications use **New demo exam**.

All passwords and secrets in `docker-compose.yml` are dummy values for local use.

## Payment design

- An applicant has **one fee order, ever** (unique constraint). Retries reuse it,
  and the gateway captures an order at most once, so repeats cannot charge twice.
- A gateway timeout means "unknown", never "failed". The reconciler worker asks
  the status query until it learns the answer.
- Callbacks, status answers and pay responses all go through one function, under
  a row lock. A success is final.
- If the gateway ever reports a second captured payment for an order, it is
  refunded once.

**Assumption:** SC, ST and PWD applicants get the full fee waiver. The brief does
not say who is eligible.

## Layout

| Path | Contents |
|---|---|
| `packages/shared` | outbox, inbox, broker topology, retries, event versions, trace ID, clock, auth |
| `services/application` | applications, fees, reconciler worker |
| `services/examops` | centres, candidates, allocation and its worker |
| `services/evaluation` | uploads, sheet reading, keys, scoring, normalisation, result revisions |
| `services/results` | read model of published results; keeps answering with scoring down |
| `services/notification` | SMS, WhatsApp and in-app notices, department notices, seat-change notices |
| `simulators/hub` | scanning hub that generates and uploads sheets |
| `simulators/gateway` | payment gateway with failure switches |
| `simulators/vendors` | SMS (100/s limit, silent drops), WhatsApp and 40 department endpoints |
| `web` | React pages: `theme/theme.css`, `components/ui` (Ant Design), `components/charts` (Recharts), `pages` |
| `scenarios` | scenario runner and invariant checks |
| `infra/` | database initialisation |

`--no-deps` stops `compose run` from resetting scaled workers back to one copy.
