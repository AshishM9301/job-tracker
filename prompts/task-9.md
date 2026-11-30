# Task 9 — Redis queue + "Sync now"

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Implement **only NOTES.md task 9**. Read this whole prompt, then
`SPEC.md` §0, §4, §7, §9, §11, §12 and §13, `NOTES.md` task 9, Current status,
Known limitations and Conventions, and `REVIEW.md` before editing anything.

Baseline:

- `git --no-pager log --oneline -10` currently shows HEAD `cb37b9c`. The working
  tree may still contain the uncommitted task-8 fix set (`NOTES.md`,
  `REVIEW.md`, `worker/src/worker/{config,logging_setup,scheduler}.py`,
  `worker/tests/test_scheduler.py`, and untracked `worker/tests/test_config.py`,
  `worker/tests/test_logging_setup.py`, `prompts/task-8.md`). Treat that as the
  current state: do not revert it, do not edit it unnecessarily, and do not
  commit anything.
- `REVIEW.md` has **no open BLOCKER and no open SHOULD FIX**; its items are
  optional NOTEs. Task 9 is **not blocked**.
- Task 9 is a later-phase task (SPEC §13), but it is the next unchecked item in
  `NOTES.md` and its input tasks 4 and 7 are complete. Do **not** start task 10
  (Gmail drafts). Do not implement sending, `gmail.compose`, `jobs.create`,
  `jobs.delete` or `emails.list`.

---

## 1. Goal

Deliver the task 9 definition of done from `NOTES.md`:

1. Enable the optional `queue` profile and add a Redis queue client.
2. A "Sync now" action in the web app enqueues exactly one manual batch.
3. A worker consumer processes queued requests one at a time, with bounded
   retry/backoff for run-level failures.
4. Sync run status is exposed in the UI (state, times, counts, error class only).
5. With the profile off, v1 behaviour is unchanged. With Redis down, the web
   action reports "unavailable" and the scheduled worker path keeps running.

Done when:

- One click of "Sync now" enqueues exactly one request; a second click while it
  is pending returns `already_queued` and enqueues nothing.
- The consumer runs exactly one `run_batch` per request, records a run status,
  retries run-level failures at most 3 attempts with backoff, and never crashes
  its loop on a Redis error or a malformed request.
- `docker compose config --services` without the profile lists exactly the v1
  services (`db`, `migrate`, `web`, `worker`); with `--profile queue` it also
  lists `redis` and `queue-worker`.
- The `/emails` page has a working "Sync now" button and status panel; it
  degrades cleanly when Redis is not running.
- No schema or migration change, no email content stored or logged, no live
  Gmail batch run.
- Worker and web checks are green; `NOTES.md` is updated and nothing is
  committed.

---

## 2. Hard rules (non-negotiable)

- **Scope.** Only the files in §3. If you need a change outside that list, stop
  and report instead of expanding the task.
- **No live Gmail, no live Ollama, no real mailbox.** Do not start the
  `worker` or `queue-worker` compose services. Do not run a real batch. Never
  mount, read or reproduce `secrets/`. Live Gmail OAuth is still pending owner
  action.
- **Secrets.** Never open, read, print, grep, hash or echo `.env` or `secrets/`.
  Never run `Get-Content .env`, `docker compose config` without `--quiet`, or
  `docker compose exec db env`. Never log or paste a connection string, Redis
  URL with credentials, password or token. `docker compose config --quiet` and
  `docker compose --profile queue config --services` (names only) are allowed.
- **Containers only.** Run every application command in a project container:
  Python/pytest/ruff in the worker image, Node/npm/tsc/vitest in
  `job-tracker-web-builder`. Never run host Python, `pip`, `pytest`, `ruff`,
  `npm`, `npx`, `node`, `tsc`, `vitest` or `psql`.
- **No secrets mounts for tests.** Use plain `docker run` for worker tests, never
  `docker compose run worker` or `docker compose run queue-worker`.
- **No schema, migration, contract-breaking or topology surprises.** Do not edit
  `web/src/server/db/schema.ts`, `web/drizzle/`, the worker SQL, the batch
  pipeline, the Gmail/Ollama/extractor modules, or the existing job/email
  procedures. The only contract additions are the new `sync` procedures.
- **Privacy.** Queue payloads, status values and logs may contain only a request
  id, timestamps, counts, the pipeline `run_id`, a state and an exception class
  name. Never a body, subject, sender, address, snippet, error text, Redis URL,
  or connection string.
- **v1 unchanged with the profile off.** Redis stays behind `profiles:
  ["queue"]`. The scheduled `worker` service must not depend on Redis. The web
  app must still start and serve `/`, `/board`, `/jobs/[id]` and `/emails` when
  Redis is absent.
- **Binding unchanged.** The compose web mapping stays
  `127.0.0.1:${WEB_PORT:-3000}:3000`. `db`, `worker` and `queue-worker` publish
  no ports.
- **No commits.** Leave everything uncommitted. Do not `git add`, do not
  `git commit`.

---

## 3. Scope — files that may be edited

Create:

- `worker/src/worker/queue.py`
- `worker/src/worker/consumer.py`
- `worker/tests/test_queue.py`
- `worker/tests/test_consumer.py`
- `worker/tests/test_cli.py`
- `web/src/server/sync/client.ts`
- `web/src/server/sync/status.ts`
- `web/src/server/sync/client.test.ts`
- `web/src/server/sync/status.test.ts`
- `web/src/server/trpc/routers/sync.ts`
- `web/src/components/sync/SyncNowPanel.tsx`

Edit:

- `worker/src/worker/config.py` — add an optional `redis_url` setting
  (`REDIS_URL`, default `redis://redis:6379/0`); keep every existing setting and
  default unchanged.
- `worker/src/worker/run.py` — add `run_queue(settings)`; leave `run_once` and
  `run_scheduler` behaviour unchanged.
- `worker/src/worker/cli.py` — add a mutually exclusive `--queue` flag;
  default stays scheduler mode.
- `worker/requirements.txt` — add the Redis client, pinned to the resolved
  version (never from memory).
- `worker/tests/test_run.py` — add the `run_queue` delegation test only.
- `docker-compose.yml` — `REDIS_URL` for `web`; new `queue-worker` service
  behind `profiles: ["queue"]`.
- `.env.example` — update the `REDIS_URL` comment.
- `SPEC.md` — only §4 (service graph), §9 (new `sync` procedures), §11
  (`REDIS_URL` usage) and §13 (task 9 status).
- `README.md` — a short "Manual sync (optional)" subsection only.
- `web/src/server/trpc/contracts.ts` — add the `sync` input/output schemas.
- `web/src/server/trpc/root.ts` — register the `sync` router.
- `web/src/app/emails/page.tsx` — render the sync panel; keep the ledger
  placeholder text and note that `emails.list` is still `NOT_IMPLEMENTED`.
- `web/package.json`, `web/package-lock.json` — add the Redis client, resolved
  by npm (never hand-pinned).
- `NOTES.md`

Verify only; do not edit unless a real defect blocks the task, in which case
stop and report:

- `worker/src/worker/{pipeline,db,scheduler,gmail_client,ollama_client,extractor,filter,link,models,logging_setup}.py`
- `worker/Dockerfile`, `worker/.dockerignore`, `web/Dockerfile`,
  `web/.dockerignore`
- `web/src/server/jobs/**`, `web/src/components/jobs/**`,
  `web/src/components/board/**`, `web/src/lib/**`
- `.gitignore`, root `.dockerignore`
- existing tests and fixtures

**Do not** add a database table, a migration, a `runs` table, or an
`emails.list` implementation. Do not touch `REVIEW.md`.

---

## 4. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- Start read-only:

  ```powershell
  git status --short
  git --no-pager log --oneline -10
  ```

- Build/use the check images:

  ```powershell
  docker build -t job-tracker-worker ./worker
  docker build --target builder -t job-tracker-web-builder ./web
  ```

- Python checks (worker image only):

  ```powershell
  docker run --rm job-tracker-worker pytest
  docker run --rm job-tracker-worker ruff check --no-cache .
  docker run --rm job-tracker-worker ruff format --check --no-cache .
  ```

  `--no-cache` is required because the image runs as a non-root user.

- Web checks (builder image only):

  ```powershell
  docker run --rm job-tracker-web-builder npm test
  docker run --rm job-tracker-web-builder npm run typecheck
  docker run --rm job-tracker-web-builder npm run lint
  docker run --rm job-tracker-web-builder npm run build
  ```

- Add the web dependency without host npm. Copy the two manifests to a temp
  directory, resolve there in the builder image, and copy them back:

  ```powershell
  $dep = Join-Path $env:TEMP "jt-task9-npm"
  New-Item -ItemType Directory -Force $dep | Out-Null
  Copy-Item web\package.json,web\package-lock.json $dep
  docker run --rm -v "${dep}:/app" -w /app job-tracker-web-builder npm install redis@latest --save
  Copy-Item (Join-Path $dep "package.json") web\package.json
  Copy-Item (Join-Path $dep "package-lock.json") web\package-lock.json
  ```

  Then rebuild the builder image. Record the resolved version from
  `package-lock.json` in `NOTES.md` → Resolved versions. Delete the temp
  directory afterwards.

- Add the worker dependency without host pip. Resolve it in the existing worker
  image, then pin the exact version in `worker/requirements.txt` and rebuild:

  ```powershell
  docker run --rm --entrypoint pip job-tracker-worker index versions redis
  ```

  Record the resolved version from the pinned requirements line and, if useful,
  `docker run --rm job-tracker-worker pip show redis` after the rebuild.

- Compose checks (names only, no env values):

  ```powershell
  docker compose config --services
  docker compose --profile queue config --services
  docker compose config --quiet
  docker compose --profile queue config --quiet
  ```

- Never print `.env`, `secrets/`, a full `docker compose config`, Redis URLs
  with credentials, or a connection string.

---

## 5. Design contract

Use these exact names so both languages agree. Adapt only if local code
requires it, and record any deviation in `NOTES.md`.

### 5.1 Redis keys and payload

- `jobtracker:sync:requests` — list of JSON request payloads
  (`{"request_id":"<uuid>","requested_at":"<ISO-8601>"}`).
- `jobtracker:sync:queued` — string marker, set with `NX` and a 600 s TTL, so
  one click cannot enqueue duplicates. Deleted by the consumer when it takes
  the request, or expires.
- `jobtracker:sync:status` — hash with string values:
  `state` (`idle` | `queued` | `running` | `done` | `failed`),
  `request_id`, `queued_at`, `started_at`, `finished_at`, `run_id`,
  `fetched`, `retried`, `skipped_by_filter`, `skipped_by_llm`, `llm_failed`,
  `jobs_inserted`, `jobs_updated`, `last_error_class`.
- No email id, subject, sender, body, error text or URL in any key or payload.

### 5.2 Web request contract

`sync.request` (mutation, no input) returns:

```ts
{ queued: boolean, reason: "queued" | "already_queued" | "redis_unavailable",
  requestId: string | null }
```

Order: `SET jobtracker:sync:queued 1 NX EX 600`; if not set return
`already_queued`; otherwise `HSET` status to `state=queued` with the request id
and time, `LPUSH` the request JSON, and return `queued`. If any Redis call
fails, best-effort delete the marker and return `redis_unavailable` — never
throw a 500 and never leak the error text.

`sync.status` (query, no input) returns:

```ts
{ available: boolean, status: SyncStatus | null }
```

`SyncStatus` mirrors the hash with camelCase fields; all numeric fields are
non-negative integers, all timestamps are ISO strings or `null`, and
`lastErrorClass` is a class name or `null`. `available: false` when Redis
cannot be reached. A malformed/unknown hash must produce `status: null`, not an
exception. Validate the Redis value with zod before returning it.

### 5.3 Worker queue client (`worker/src/worker/queue.py`)

- `QueueUnavailableError` wrapping any Redis connection/timeout error. Never
  include the URL or server message in the exception text or logs.
- `SyncRequest` dataclass (`request_id`, `requested_at`).
- `SyncQueue` with lazy connection and:
  - `take(timeout=1)` → oldest request or `None`; delete the marker when a
    valid request is taken; discard a malformed payload with a fixed log line
    and continue;
  - `mark_running`, `mark_done(report)`, `mark_failed(error_class)`;
  - `close()`.
- Status writes use the pipeline's `BatchReport` counts only.

### 5.4 Consumer (`worker/src/worker/consumer.py`)

- `serve_queue(settings, *, queue=None, batch_fn=run_batch, stop_event=None,
  install_signal_handler=True, backoff_seconds=(5.0, 30.0)) -> int`.
- Loop until the stop event:
  - on `QueueUnavailableError`, log only the class name, wait with backoff
    (capped at 30 s), and keep the process alive; reset the backoff after a
    successful operation;
  - on a request, `mark_running`, then call `batch_fn(settings)` once;
  - on a run-level failure (`RUN_LEVEL_ERRORS` from `scheduler`) or any
    unexpected `Exception`, log only the class name, wait
    `backoff_seconds[attempt]` using `stop_event.wait(...)`, and retry; after
    3 attempts `mark_failed` with the class name and continue;
  - on success `mark_done(report)`.
- Do not catch `BaseException`, `KeyboardInterrupt` or `SystemExit`. Do not
  catch a broad exception outside this consumer boundary.
- SIGTERM sets the stop event; restore the previous handler and close the queue
  in `finally`. Return 0 on a clean stop.
- Per-email failures stay in the existing pipeline/ledger logic
  (`attempts < 3`). Do not add a second per-email retry mechanism.
- A manual batch and a scheduled batch may collide when both are enabled. That
  is accepted for this task: the pipeline's dedupe keys and ledger make a
  collision harmless. Do not add a cross-process lock; record the accepted
  limitation in `NOTES.md`.

### 5.5 CLI and compose

- `cli.py`: `--queue` and `--once` are mutually exclusive. No flag keeps
  scheduler mode. A rejected combination exits 2 with a short usage message.
- `run.py`: `run_queue(settings)` delegates to `consumer.serve_queue`.
- `docker-compose.yml`:
  - `web` gets
    `REDIS_URL: ${REDIS_URL:-redis://redis:6379/0}` and no `depends_on: redis`.
  - New `queue-worker`: builds `./worker`, `profiles: ["queue"]`,
    `command: ["python", "-m", "worker", "--queue"]`, `env_file: .env`,
    the same `DATABASE_URL`/`OLLAMA_*`/`GMAIL_*`/`REDIS_URL` environment and
    read-only `secrets/` mounts as `worker`, `extra_hosts:
    host.docker.internal:host-gateway`, no `ports:`, `restart:
    unless-stopped`, `networks: [internal]`, and `depends_on` `db` healthy,
    `migrate` completed and `redis` healthy.
  - Do not change the existing `worker` service.
- Keep `redis` behind the `queue` profile.

---

## 6. Numbered steps

### Step 1 — baseline

Read the SPEC sections and NOTES sections listed at the top. Run the two
read-only git commands. Confirm the expected uncommitted task-8 set is present
and do not modify it.

### Step 2 — worker dependency and settings

Resolve the Redis client version in the worker image (§4), pin it in
`worker/requirements.txt`, rebuild the image, and add `redis_url` to
`Settings` (`REDIS_URL`, default `redis://redis:6379/0`). Do not change any
other setting. Keep existing `test_config.py` cases green.

### Step 3 — worker queue client

Implement `worker/src/worker/queue.py` per §5.3. No log line may contain the
Redis URL, a request payload, or a server error string.

### Step 4 — consumer, CLI and entry point

Implement `worker/src/worker/consumer.py` per §5.4, add `run_queue` to
`run.py`, and the `--queue` flag to `cli.py`. Leave `run_once` and
`run_scheduler` untouched.

### Step 5 — worker tests

Create `worker/tests/test_queue.py`, `worker/tests/test_consumer.py` and
`worker/tests/test_cli.py` using fakes only. Cover the cases in §7.1. No test
may require a real Redis, network, database or `secrets/`.

### Step 6 — web dependency and Redis client

Resolve the `redis` npm package (§4), rebuild the builder image, and implement:

- `web/src/server/sync/client.ts` — lazy client with a short connect/command
  timeout, `requestSync()` and a small injectable factory so tests can pass a
  fake. On failure throw a typed internal error; never log the URL.
- `web/src/server/sync/status.ts` — read/parse the status hash with zod; map
  malformed data to `null`.

Keep the client usable after a failed connection (reset the cached client so a
later request can retry).

### Step 7 — contract, router and API

Add the `sync` schemas to `contracts.ts`, create
`web/src/server/trpc/routers/sync.ts`, and register it in `root.ts`. Use the
router's generic error wrapper pattern from `jobs.ts`: never expose SQL, Redis
or connection details; `redis_unavailable` is a normal result, not a
`TRPCError`.

Add web unit tests in `client.test.ts` and `status.test.ts` (§7.2).

### Step 8 — UI

Create `web/src/components/sync/SyncNowPanel.tsx` (client component) and render
it from `web/src/app/emails/page.tsx`. Requirements:

- "Sync now" button; disabled while the mutation is pending or the status is
  `queued`/`running`.
- After a request show one of: "Sync requested", "A sync is already queued",
  "Queue unavailable — the scheduled sync still runs".
- Show the last run state, start/finish times, counts and error class when a
  status exists. Poll `sync.status` every 10 s with React Query; invalidate it
  after a request.
- Keep the existing "processed emails are not listed yet" placeholder and
  state that `emails.list` remains `NOT_IMPLEMENTED`. No email content, no
  `mailto:`, no new component library.

### Step 9 — compose, env example, docs

Apply the §5.5 compose changes, update the `REDIS_URL` comment in
`.env.example`, and make the minimal SPEC §4/§9/§11/§13 updates plus the short
README subsection. Do not change the v1 binding, the `db`/`worker` port
posture, or the scheduled worker service.

### Step 10 — verification

Run everything in §7. Then update `NOTES.md` per §8. Do not commit.

---

## 7. Tests to run

### 7.1 Worker tests (fakes only)

`worker/tests/test_queue.py`:

- `take()` returns the oldest payload, deletes the marker, and maps malformed
  JSON to `None` without raising.
- Any Redis error becomes `QueueUnavailableError`; its text contains no URL.
- `mark_running` / `mark_done` / `mark_failed` write only the allowed fields;
  counts come from a `BatchReport`; a sentinel body/address/error string never
  appears in the stored hash.

`worker/tests/test_consumer.py`:

- One queued request → exactly one `batch_fn` call, `state=done`, counts
  recorded.
- Two queued requests are processed one at a time (second batch starts only
  after the first returns).
- A run-level failure retries exactly 3 times with the injected backoff and
  ends `failed` with the class name only; the loop then handles the next
  request.
- A Redis outage at `take()` logs only the class name, runs no batch, waits
  with backoff, and exits cleanly when the stop event is set.
- A stop event set before the first take returns 0 without a batch.
- Privacy: a sentinel marker in a simulated exception is absent from records
  and stored status.

`worker/tests/test_cli.py`:

- `--queue` dispatches `run_queue`, no flag dispatches `run_scheduler`,
  `--once` dispatches `run_once`, and `--once --queue` exits 2 without calling
  any of them.

`worker/tests/test_run.py`: add one delegation test for `run_queue`.

### 7.2 Web tests (fakes only)

- `requestSync` returns `queued` and writes one request; a second call while
  the marker exists returns `already_queued` and writes nothing.
- A failing fake client returns `redis_unavailable`, does not throw, and the
  marker is cleaned up best-effort.
- `readSyncStatus` parses a valid hash, maps malformed values/unknown states to
  `status: null`, and reports `available: false` on a connection failure.
- The output schemas reject unknown fields/states and accept `null` timestamps.

### 7.3 Container checks

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .

docker build --target builder -t job-tracker-web-builder ./web
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm run build

docker compose config --quiet
docker compose --profile queue config --quiet
```

Report the exact pass/skip counts. Existing worker DB/LLM tests stay skipped;
do not enable them.

### 7.4 Profile-off and Redis smoke

1. `docker compose config --services` must list only `db`, `migrate`, `web`,
   `worker` (no `redis`, no `queue-worker`).
2. `docker compose --profile queue config --services` must include `redis` and
   `queue-worker` in addition.
3. Start only the v1 stack:

   ```powershell
   docker compose up -d db migrate web
   docker compose ps -a migrate
   ```

   `migrate` must show `Exited (0)`; `GET /api/trpc/meta.health` must return
   `ok`; `/emails` must render. With Redis absent the sync panel must show the
   "unavailable" state and the page must not error.

4. Start Redis only, without any worker:

   ```powershell
   docker compose --profile queue up -d redis
   docker compose --profile queue exec -T redis redis-cli ping
   ```

5. In the browser at `http://127.0.0.1:${WEB_PORT:-3000}/emails`, click
   **Sync now** once. Expect "Sync requested".
6. Verify exactly one request is queued:

   ```powershell
   docker compose --profile queue exec -T redis redis-cli LLEN jobtracker:sync:requests
   docker compose --profile queue exec -T redis redis-cli HGETALL jobtracker:sync:status
   ```

   `LLEN` must be `1`; the status must show `state queued` and no email data.
7. Click again. Expect "already queued" and `LLEN` still `1`.
8. Stop Redis and click again:

   ```powershell
   docker compose --profile queue stop redis
   ```

   Expect the "unavailable" message, no 500, and `/emails` still rendering.
9. Clean up: restart Redis only if needed to delete the keys, then
   `DEL jobtracker:sync:requests jobtracker:sync:queued jobtracker:sync:status`,
   stop Redis, and leave `db`/`migrate`/`web` as you found them. Do not run
   `docker compose down -v`, do not stop unrelated containers, and never start
   `worker` or `queue-worker`.

If no browser is available, report `manual sync check: not run — no browser`
and rely on the web unit tests. Do not claim it passed.

### 7.5 Explicitly not run

- No `queue-worker` or `worker` compose service: both mount `secrets/` and
  would read the owner's real mailbox. The consumer tests with a fake batch are
  the proof.
- No live Gmail, Ollama, real mailbox or `secrets/` mount.
- No schema or migration verification beyond confirming they are unchanged.
- No `emails.list` implementation or verification.

---

## 8. Update NOTES.md, do not commit

Update `NOTES.md`:

- Mark `### [x] 9. (later) redis queue + "Sync now" button` checked **only if
  every done-when item is met**; otherwise leave it unchecked and state what
  remains.
- Current status: tasks 1–9 complete; task 10 remains later; live Gmail access
  still pending owner action.
- Add `## Session notes — task 9 (Redis queue + Sync now)` with:
  - files touched, and confirmation that the schema, migrations, pipeline,
    Gmail/Ollama/extractor modules and existing job/email procedures are
    unchanged;
  - the Redis keys, payload, state machine, retry/backoff policy and degrade
    behaviour;
  - the resolved web and worker Redis client versions in the Resolved versions
    table (source: `web/package-lock.json` and `worker/requirements.txt`);
  - accepted limitations: manual and scheduled batches can collide (pipeline
    idempotency makes it harmless), the profile-off button shows unavailable,
    and `emails.list` is still unimplemented;
  - every command and exact result, including profile-off/on service lists and
    the manual enqueue result (or "not run — no browser");
  - the explicit not-run items from §7.5;
  - confirmation that no `.env`/`secrets/` value was read or printed and
    nothing was committed.
- If a required check failed or could not run, say so plainly; do not mark it
  pass.

Do **not** commit. Do not `git add`.

---

## 9. Report format

Reply with exactly this shape, short and factual:

```text
Task 9 complete.

Done:
- Worker queue/consumer: <one line>
- Web sync API/UI: <one line>
- Compose/profile: <one line>
- Degraded path: <one line>

Files:
- created: <paths>
- edited: <paths>

Verification:
- worker pytest: <N passed, N skipped>
- worker ruff: <pass/fail>
- worker format: <pass/fail>
- web tests: <N passed>
- typecheck: <pass/fail>
- lint: <pass/fail>
- build: <pass/fail>
- compose profile off/on: <pass/fail>
- redis smoke: <pass/fail/not run — reason>
- manual sync check: <pass/not run — reason>
- live queue batch: not run — would read the real mailbox; fake-consumer tests cover it

Resolved versions:
- worker redis: <version>
- web redis: <version>

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data, secret file
contents or long logs.

STOP
