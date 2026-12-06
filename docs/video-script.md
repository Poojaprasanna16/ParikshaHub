# Video script (about 3 minutes)

Before recording: `docker compose --profile tools down -v`, `docker compose up -d --build --wait`,
`docker compose run --rm --no-deps scenario demo-data`. Open http://localhost:8000 and the RabbitMQ console.

**0:00 to 0:40, architecture.** Show the diagram in docs/solution.md. Say: five services, each with its own
database; events go through RabbitMQ with an outbox on the sending side and an inbox on the receiving side, so
delivery is at least once and handled once. Workers are separate containers. Results service holds its own copy so it
survives scoring being down.

**0:40 to 1:50, one candidate, application to published result.**
1. Register and apply in the web page; pay ₹500 (queue `examops.application-confirmed` shows the event).
2. Staff: set closing date in the past, run allocation, make official; show the card queue draining; candidate
   uploads photo and downloads the admit card.
3. Staff: scan sheets, provisional key, final key, schedule publication. Show `result.rows` then
   `result.revision-ready` on the RabbitMQ console; advance the clock; candidate opens My result: rank and marks.
4. Notification: SMS/WhatsApp counts in the revision summary.

**1:50 to 2:50, scenario 11 live with a worker killed.**
`docker compose run --rm --no-deps scenario 11 --seed 42`; when scoring starts, in another terminal
`docker compose kill evaluation-worker`, then `docker compose up -d evaluation-worker`. Show the queue returning the
slice, the run finishing, and the invariant check printing no duplicates and no lost sheets.

**2:50 to 3:00, close.** Point to docs/operations.md: real numbers, 1,400 lookups per second per container,
SMS limit math, what is estimated, what is not built.
