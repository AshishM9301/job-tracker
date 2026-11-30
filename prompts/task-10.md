# Fix prompt — REVIEW.md task-9 SHOULD FIX items (task 10 blocked)

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `REVIEW.md`, `SPEC.md` §0, §4, §9,
§11, `NOTES.md` (Current status, task 9 session notes, Known limitations) before
editing anything.

**This is not task 10.** `REVIEW.md` has **no BLOCKER** and **five open SHOULD
FIX** items against the task-9 sync queue. **Task 10 (Gmail drafts) is blocked
until those five items are fixed and verified.** Fix only the five items below.
Do not start task 10, do not add `gmail.compose`, a draft builder, `jobs.draft_id`
usage, a send path, or any UI for drafting. If a fix appears to need a file
outside §2, stop and report instead of expanding scope.

Baseline:

- `git --no-pager log --oneline -10` shows HEAD `5db735d` ("Implement task 8
  security and code review fixes"). `git status` shows the **uncommitted task-9
  set**: modified `.env.example`, `NOTES.md`, `README.md`, `REVIEW.md`,
  `SPEC.md`, `docker-compose.yml`, `web/package{,-lock}.json`,
  `web/src/app/emails/page.tsx`, `web/src/server/trpc/{contracts,root}.ts`,
  `worker/requirements.txt`, `worker/src/worker/{cli,config,run}.py`,
  `worker/tests/test_run.py`; untracked `prompts/task-9.md`,
  `web/src/components/sync/`, `web/src/server/sync/`,
  `web/src/server/trpc/routers/sync.ts`, `worker/src/worker/{consumer,queue}.py`,
  `worker/tests/test_{cli,consumer,queue}.py`. That is the current state: do not
  revert it, do not stage it, do not commit anything.
- `REVIEW.md` was written read-only; its tests/lint/build/smoke results are
  unverified. This session must actually run them (§4) and record exact results.

---

## 1. Findings to fix

Only these five. Do not fix `REVIEW.md` NOTE items 1–7 except insofar as a fix
below requires touching the same lines (the new regression tests in §3 cover
NOTE 5's gaps for these paths; NOTE 2/3/4/6/7 stay out of scope).

### FIX 1 — partial enqueue leaves a permanent `queued` state

`web/src/server/sync/client.ts` `requestSync` (the `hSet` → `lPush` block) sets
the status hash to `state=queued` and then pushes the request. It also leaves the
**previous** run's `runId`/counts in the hash. If `hSet` or `lPush` fails, the
catch deletes only the marker, so the status hash still says `queued` with no
request in the list; `SyncNowPanel.tsx` disables the button while `queued`, so
the UI deadlocks until the hash is removed manually.

Required behaviour:

- Before writing the queued status, `DEL jobtracker:sync:status` so no field from
  the previous run survives.
- On any failure after the marker is set, best-effort `DEL` **both**
  `MARKER_KEY` and `STATUS_KEY` in one `del(...)` call, then keep the existing
  `{ queued: false, reason: "redis_unavailable", requestId: null }` result.
  Never throw, never return or log the Redis error text or URL.
- A second click while the marker exists must still return `already_queued`.

### FIX 2 — `queued`/`running` status never clears

Neither writer sets a TTL on `jobtracker:sync:status`, and nothing resets it when
the consumer never starts or dies before `mark_running`. Starting Redis without a
consumer and clicking **Sync now** leaves the button disabled forever.

Required behaviour:

- Add a TTL on every status write, refreshed on each state change:
  - web `client.ts`: `QUEUED_STATUS_TTL_SECONDS = 600` (same as
    `MARKER_TTL_SECONDS`), applied after the queued `hSet`.
  - worker `queue.py`: `RUNNING_STATUS_TTL_SECONDS = 7200` after `mark_running`,
    and `FINAL_STATUS_TTL_SECONDS = 86400` after `mark_done` / `mark_failed`.
- The hash therefore self-heals: a `queued` hash disappears with the marker
  (10 min) when no consumer takes the request, and a `running` hash from a dead
  consumer disappears after 2 h. Once it is gone, `sync.status` returns
  `status: null`, the panel re-enables the button and shows "No sync run recorded
  yet." This is the accepted fix; do not invent a new contract field and do not
  change `status.ts`/`contracts.ts`.
- Trade-off to record in `NOTES.md`: a manual request whose consumer never
  starts allows a second enqueue after the marker TTL, and the last-run display
  is only kept for 24 h. Duplicate manual batches are harmless because the
  pipeline's dedupe keys and ledger are idempotent.

### FIX 3 — `mark_running`/`mark_failed` keep stale fields

`worker/src/worker/queue.py` `mark_running` writes only
`state/requestId/startedAt/lastErrorClass` and `mark_failed` only
`state/finishedAt/lastErrorClass`. `hset` merges, so a failed run still shows the
previous successful run's `runId` and counts, and `mark_running` pairs a new
`startedAt` with the old `finishedAt`.

Required behaviour:

- `mark_running`: `HDEL` the stale fields (`runId`, `finishedAt`, `fetched`,
  `retried`, `skippedByFilter`, `skippedByLlm`, `llmFailed`, `jobsInserted`,
  `jobsUpdated`, `lastErrorClass`) and then `HSET` `state`, `requestId`,
  `startedAt`. Keep `queuedAt` if present.
- `mark_failed`: `HDEL` `runId` and all seven count fields, then `HSET` `state`,
  `finishedAt`, `lastErrorClass` (class name only, via `_safe_class_name`). Keep
  `requestId`/`queuedAt`/`startedAt` if present.
- `mark_done`: keep the current full mapping (it overwrites `runId`,
  `finishedAt`, every count and `lastErrorClass`); no stale field remains.
- Every write still uses `_call(...)` so failures become
  `QueueUnavailableError` with a class name only, and every write still refreshes
  the FIX 2 TTL.

### FIX 4 — SIGTERM during retry backoff leaves state `running`

`worker/src/worker/consumer.py` (the `if stop.is_set(): break` after `_backoff`)
breaks the attempt loop without `mark_failed`, so the status hash stays `running`
and the panel stays disabled (until FIX 2's TTL, but the state must be honest).

Required behaviour:

- When the stop event is set during the retry backoff, best-effort
  `mark_failed("ShutdownInterrupted")` before leaving the request. Guard that
  call with `except QueueUnavailableError` and log only the class name; it must
  never escape the loop and must never write error text.
- `ShutdownInterrupted` is a fixed class-name-shaped value and passes
  `_safe_class_name`; do not pass an exception object or message.
- A clean stop before any request is taken still writes nothing.

### FIX 5 — a taken request can be lost if `mark_running` fails

`take()` deletes the marker, then `consumer.py` calls `mark_running`; if that
raises, the popped request is gone with no status write and no batch.

Required behaviour:

- Add `SyncQueue.requeue(self, request: SyncRequest) -> None` that pushes the
  original payload back onto `REQUESTS_KEY`
  (`{"request_id": …, "requested_at": …}` via `lPush`/`_call("lpush", …)`).
- In the consumer, wrap `mark_running` in `except QueueUnavailableError`:
  best-effort `requeue(request)`, log only the class name, then apply the normal
  outage backoff (`_backoff(stop, backoff_seconds[outage_index])`, capped by
  `_backoff`, incrementing `outage_index` the same way as the existing outage
  path) and continue — no batch runs for that attempt. If `requeue` itself
  raises `QueueUnavailableError`, log its class name and continue; the request is
  then unrecoverable while Redis is down, and the web button is already
  re-enabled because the marker was consumed.
- No payload, URL, id or error text in logs beyond the existing class names;
  a request id is allowed in logs only if already logged elsewhere.

---

## 2. Scope — files that may be edited

Allowed:

- `web/src/server/sync/client.ts`
- `web/src/server/sync/client.test.ts`
- `worker/src/worker/queue.py`
- `worker/src/worker/consumer.py`
- `worker/tests/test_queue.py`
- `worker/tests/test_consumer.py`
- `NOTES.md`

Verify only; do not edit:

- `web/src/server/sync/status.ts`, `web/src/server/sync/status.test.ts`
- `web/src/components/sync/SyncNowPanel.tsx`, `web/src/app/emails/page.tsx`
- `web/src/server/trpc/{contracts,root}.ts`, `web/src/server/trpc/routers/sync.ts`
- `web/src/server/db/schema.ts`, `web/drizzle/`
- `worker/src/worker/{pipeline,db,run,config,cli,scheduler}.py`,
  `worker/src/worker/{gmail_client,ollama_client,extractor,filter,link,models,logging_setup}.py`
- `docker-compose.yml`, both Dockerfiles, both `.dockerignore` files,
  `.env.example`, `README.md`, `SPEC.md`, `REVIEW.md`
- package manifests/lockfiles

No new dependency, no schema or migration change, no contract change, no
`emails.list`, no `jobs.create`/`delete`, no task-10 feature. Do not touch
`.env` or `secrets/`.

---

## 3. Numbered steps

1. **Baseline.** Run `git status --short` and
   `git --no-pager log --oneline -10`. Read `REVIEW.md` SHOULD FIX 1–5,
   `client.ts`, `queue.py`, `consumer.py` and both test files. Confirm each
   finding in the code, not just the review.

2. **FIX 1 (web enqueue).** In `requestSync`: `DEL STATUS_KEY` before the
   queued `hSet`; on the inner failure, `del(MARKER_KEY, STATUS_KEY)`
   best-effort. Keep the marker `NX EX 600` semantics and the
   `already_queued`/`redis_unavailable` outcomes exactly as contracted.

3. **FIX 2 (status TTL).** Add `expire(key, seconds)` to the `SyncRedis`
   interface in `client.ts` and call it with `QUEUED_STATUS_TTL_SECONDS` after
   the queued write. In `queue.py`, add the two TTL constants and call
   `_call("expire", STATUS_KEY, ttl)` after each `mark_*` write.

4. **FIX 3 (stale fields).** Apply the `HDEL` + `HSET` rewriting described in
   §1 FIX 3, preserving the existing privacy rules (counts only, class name
   only, no text).

5. **FIX 4 (interrupted backoff).** Mark `ShutdownInterrupted` on stop during
   backoff, guarded so a Redis failure there is logged by class name only and
   the loop still returns 0.

6. **FIX 5 (requeue).** Add `SyncQueue.requeue` and the consumer's
   `mark_running` failure path with outage backoff, then continue the loop.

7. **Worker regression tests** in `worker/tests/test_queue.py` and
   `worker/tests/test_consumer.py`, fakes only (no Redis, network, DB,
   `secrets/`):
   - `expire` is called with 600 after the queued write (web) and with 7200 /
     86400 for `running` / `done` / `failed` (worker); a fake that fails
     `expire` maps to `QueueUnavailableError` with no URL.
   - `mark_done` (with run id and counts) followed by `mark_running("req-2")`
     leaves no `runId`, `finishedAt` or count field; `mark_done` followed by
     `mark_failed("RuntimeError")` leaves no old `runId`/counts and
     `lastErrorClass == "RuntimeError"`.
   - `mark_running` failure: `requeue` receives the same request, the batch does
     not run, and the request is processed on the next take.
   - `requeue` failure: only class names are logged; the loop continues and the
     stop event still exits 0.
   - SIGTERM during the first retry backoff: exactly one
     `mark_failed("ShutdownInterrupted")`, no further attempt, serve returns 0.
   - Privacy: the existing sentinels (`BODY_SENTINEL`, `SENTINEL_URL`) stay
     absent from the fake hash, events and logs.

8. **Web regression tests** in `web/src/server/sync/client.test.ts` (fakes
   only):
   - queued write issues `DEL STATUS_KEY` before `HSET`, then `EXPIRE` with
     600;
   - `lPush` failure deletes the marker **and** the status key, returns
     `redis_unavailable`, and a later call can queue again;
   - `hSet` failure behaves the same (no status left behind);
   - `already_queued` writes neither the status hash nor a request.
   Update the existing `FakeRedis` to implement `expire` and to accept the
   two-key `del` (it currently asserts `key === MARKER_KEY`).

9. **Run every check** in §4, in containers only. Fix failures. Do not skip
   lint, build or the compose checks.

10. **Update `NOTES.md`** per §5. Do not commit.

---

## 4. Tests to run

Windows + PowerShell, from `E:\projects\endev\job-tracker`, one command at a
time. Every application command runs in a project container: Python in
`job-tracker-worker`, Node in `job-tracker-web-builder`. Never run host Python,
`pip`, `pytest`, `ruff`, `npm`, `npx`, `node`, `tsc`, `vitest` or `psql`.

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
docker compose config --services
docker compose --profile queue config --services
```

- Worker baseline is **161 passed, 11 skipped** (the opt-in DB cases stay
  skipped; do not enable them). Web baseline is **84 passed (13 files)**. Both
  must still pass, plus the new regressions.
- `--no-cache` on ruff is required because the image runs as a non-root user.
- Service lists must stay `db`, `migrate`, `web`, `worker` off-profile and add
  `redis`, `queue-worker` on-profile.
- Compose checks are `--quiet` / service names only. Never print a full
  `docker compose config`, `docker compose exec db env`, or `.env`.

### Optional Redis-only smoke (no worker)

Only if a browser and Docker are available; the worker fixes are proven by the
fake tests, not by this smoke.

```powershell
docker compose up -d db migrate web
docker compose --profile queue up -d redis
docker compose --profile queue exec -T redis redis-cli ping
```

Open `http://127.0.0.1:${WEB_PORT:-3000}/emails`, click **Sync now** once, then:

```powershell
docker compose --profile queue exec -T redis redis-cli LLEN jobtracker:sync:requests
docker compose --profile queue exec -T redis redis-cli TTL jobtracker:sync:status
docker compose --profile queue exec -T redis redis-cli HGETALL jobtracker:sync:status
```

Expect one request, `0 <= TTL <= 600` (not `-1`), and only
`state`/`requestId`/`queuedAt` (no `runId` or count fields). A second click must
return "already queued". Clean up with
`DEL jobtracker:sync:requests jobtracker:sync:queued jobtracker:sync:status`,
stop Redis, and leave `db`/`migrate`/`web` as you found them.

**Never** start the `worker` or `queue-worker` compose services: they mount
`secrets/` and would read the owner's real mailbox. No live Gmail, Ollama,
batch, or `secrets/` mount in this session. If a check cannot run, say
"not run — <reason>"; never claim a pass.

---

## 5. Update NOTES.md, do not commit

Add a `## Review fix — sync queue status and enqueue hardening` section with:

- the five findings and the fix for each (delete-on-partial-enqueue; TTLs
  600 s queued / 2 h running / 24 h final; `HDEL` stale fields; interrupted
  backoff marks `ShutdownInterrupted`; requeue on `mark_running` failure with
  outage backoff);
- the accepted trade-offs from §1 FIX 2 (status display expires, duplicate
  manual batches remain harmless through pipeline idempotency);
- the regression tests added, including the key-name parity between the worker's
  camelCase hash and the web reader (hash written by the fakes is parsed by
  `parseSyncStatus` semantics);
- a verification table with every command and its exact result, plus the
  explicit not-run items (no worker/queue-worker, no live Gmail/Ollama/secrets);
- the files touched and confirmation that schema, migrations, contracts,
  pipeline, compose binding and the v1 code paths are unchanged;
- confirmation that no `.env`/`secrets/` value was read or printed and nothing
  was committed.

Keep `### [x] 9` as checked (the task-9 behaviour is restored, not extended),
keep `### [ ] 10` unchecked, and state plainly: **task 10 remains blocked until
`REVIEW.md` SHOULD FIX 1–5 are verified fixed**; this session does not start
task 10 and does not update `REVIEW.md` itself.

Do not `git add` or `git commit`.

---

## 6. Report format

Reply with exactly this shape, short and factual:

```text
Review fix complete (REVIEW.md SHOULD FIX 1-5).

Fixed:
- <one line per fix>

Files:
- edited: <paths>

Verification:
- worker pytest: <N passed, N skipped>
- worker ruff: <pass/fail>
- worker format: <pass/fail>
- web tests: <N passed (N files)>
- typecheck: <pass/fail>
- lint: <pass/fail>
- build: <pass/fail>
- compose profile off/on: <pass/fail>
- redis TTL smoke: <pass/not run — reason>
- live worker batch: not run — would read the real mailbox; fake tests cover it

NOTES.md: updated, not committed.
Task 10: BLOCKED until REVIEW.md SHOULD FIX 1-5 are closed and re-reviewed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP
