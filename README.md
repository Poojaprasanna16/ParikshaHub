# ParikshaHub

Exam platform for the (fictional) Saptagiri State Recruitment Board.

**Status:** built to run locally. There is no live deployment; the organisers said none is needed.
Walkthrough video: _link added at submission_ (script in [docs/video-script.md](docs/video-script.md)).

Services: application, examops, evaluation, results, notification (each with its own database and workers),
plus simulators for the payment gateway, scanning hub, and SMS, WhatsApp and department endpoints.
What is built and what is not, scenario by scenario: [docs/solution.md](docs/solution.md).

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

## Documents

- [Solution document](docs/solution.md): requirements, decisions, architecture, scenario results, known bugs, use of AI
- [Events and queues](docs/events.md): every event and queue, retries, how a department verifies a notice
- [Operations](docs/operations.md): admit-card release and result day, real numbers, monitoring, cost
- [API](docs/openapi.yaml): OpenAPI for every public and department endpoint
- [Video script](docs/video-script.md)
