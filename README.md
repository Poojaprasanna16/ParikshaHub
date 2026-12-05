# ParikshaHub

Exam platform for the (fictional) Saptagiri State Recruitment Board.

**Status:** work in progress. Built so far: infrastructure and the shared
messaging library. No business services yet.

## Run

Needs only a container runtime.

```sh
docker compose up -d                  # Postgres, RabbitMQ, Redis
docker compose run --rm --build test  # type check and tests
docker compose down -v                # stop and delete data
```

RabbitMQ console: http://localhost:15672 (`pariksha` / `pariksha`, local only).

## Layout

| Path | Contents |
|---|---|
| `packages/shared` | outbox, inbox, broker topology, retries, event versions, trace ID, clock |
| `infra/` | database initialisation |
