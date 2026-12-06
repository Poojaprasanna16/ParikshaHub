# ParikshaHub

Exam platform for the (fictional) Saptagiri State Recruitment Board.

**Status:** work in progress.

| Area | State |
|---|---|
| Messaging foundation (outbox, inbox, retries, dead-letter, event versions) | built |
| Applications and exam fee, gateway simulator | built (scenario 1) |
| Seat allocation for 9 lakh applicants | built (scenario 2) |
| Admit cards with photo and QR check | built (scenario 4; scenario 5 has a test only) |
| Sheet upload and reading, answer keys, scoring, normalisation | built (scenarios 7, 10, 11) |
| Result publication with ranks, notifications, departments, objections | not built yet |
| Web pages for applicants and exam staff | built for everything above |
| Public deployment | not built yet |

## Run

Needs only a container runtime.

```sh
docker compose up -d --build --wait         # start everything
docker compose run --rm test                # type check and tests
docker compose run --rm --no-deps scenario 1 --seed 42  # scenario 1 (payment)
docker compose run --rm --no-deps scenario demo-data    # about 40 realistic applicants with Indian names
docker compose run --rm --no-deps scenario 7 --seed 42  # broken and repeated uploads
docker compose run --rm --no-deps scenario 10 --seed 42 # revised answer key
docker compose run --rm --no-deps scenario 11 --seed 42 # scoring worker killed while re-scoring
docker compose run --rm --no-deps scenario 4 --seed 7   # 5,000 cards, kills a worker halfway
docker compose run --rm --no-deps scenario 2 --seed 42  # scenario 2 (9 lakh; takes about 5 minutes)
docker compose run --rm --no-deps -e SCENARIO_APPLICANTS=50000 scenario 2   # quicker look
docker compose up -d --scale payment-reconciler=3   # more copies of a worker
docker compose kill payment-reconciler      # stop one component on its own
docker compose --profile tools down -v      # stop and delete data
```

Open **http://localhost:8000** for the web pages.

| Sign in | Details |
|---|---|
| Applicant | register on the page (made-up Aadhaar number), then use the application number and your password |
| Administrator | `admin` / `admin-demo-password` (everything, and staff accounts) |
| Applications and Finance | `applications` / `staff-demo-password` |
| Examination Centres | `centres` / `staff-demo-password` |
| Evaluation | `evaluation` / `staff-demo-password` |
| Result Publication | `publication` / `staff-demo-password` |

| Service | URL |
|---|---|
| Application API | http://localhost:8080 |
| Exam operations API | http://localhost:8082 |
| Evaluation API | http://localhost:8083 |
| Gateway simulator | http://localhost:4001 |
| Scanning hub simulator | http://localhost:4002 |
| RabbitMQ console (`pariksha` / `pariksha`) | http://localhost:15672 |

### A walk through the pages

1. **New user? Register**, then **Apply now**, then **Pay ₹500**.
2. Administrator, **Application window**: set the closing date. Then staff, **Seats and admit cards**: choose real applications, **Run allocation**,
   **Make official**. People who apply after this get no seat yet.
3. Applicant, **Admit card**: upload a photo, download the PDF.
4. Staff, **Scanning and marks**, exam `live`: **Scan sheets**, **Provisional key**,
   resolve what needs a person, **Revised final key**, **Publish marks**.
5. Applicant, **My marks**.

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
| `services/evaluation` | uploads, sheet reading, keys, scoring, normalisation |
| `simulators/hub` | scanning hub that generates and uploads sheets |
| `simulators/gateway` | payment gateway with failure switches |
| `web` | React pages: `theme/theme.css`, `components/ui` (Ant Design), `components/charts` (Recharts), `pages` |

`--no-deps` stops `compose run` from resetting scaled workers back to one copy.
| `scenarios` | scenario runner and invariant checks |
| `infra/` | database initialisation |

## Documents

- [Solution document](docs/solution.md)
