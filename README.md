# ParikshaHub

Exam platform for the (fictional) Saptagiri State Recruitment Board.

**Status:** work in progress.

| Area | State |
|---|---|
| Messaging foundation (outbox, inbox, retries, dead-letter, event versions) | built |
| Applications and exam fee, gateway simulator | built (scenario 1) |
| Allocation, admit cards, scanning, scoring, results, notifications | not built yet |
| Web interface, public deployment | not built yet |

## Run

Needs only a container runtime.

```sh
docker compose up -d --build --wait         # start everything
docker compose run --rm test                # type check and tests
docker compose run --rm scenario 1 --seed 42  # a scenario against the running system
docker compose up -d --scale payment-reconciler=3   # more copies of a worker
docker compose kill payment-reconciler      # stop one component on its own
docker compose --profile tools down -v      # stop and delete data
```

| Service | URL |
|---|---|
| Application API | http://localhost:8080 |
| Gateway simulator | http://localhost:4001 |
| RabbitMQ console (`pariksha` / `pariksha`) | http://localhost:15672 |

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
| `simulators/gateway` | payment gateway with failure switches |
| `scenarios` | scenario runner and invariant checks |
| `infra/` | database initialisation |
