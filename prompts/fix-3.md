# Fix prompt — REVIEW.md round 2: `take()` marker loss + optional status TTL

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `REVIEW.md`, `SPEC.md` §0, §4, §9 and
§11, and `NOTES.md` (Current status; "Review fix — sync queue status and enqueue
hardening"; Known limitations) before editing anything.

**This is not task 10.** `REVIEW.md` has **no BLOCKER** and **two open SHOULD
FIX** items against the sync queue. **Task 10 (Gmail drafts) remains blocked
until both are fixed and verified.** Fix only these two. Do not start task 10, do
not add `gmail.compose`, a draft builder, `jobs.draft_id` usage, a send path or
any drafting UI. If a fix appears to need a file outside §2, stop and report
instead of expanding scope.

Baseline:

- `git --no-pager log --oneline -10` shows HEAD `dd78d22` ("Enhance sync queue
  status handling and error resilience"). The working tree is **clean**; the
  previous five-finding fix set is committed (it was committed, not left
  uncommitted, despite the earlier prompt — treat it as current state and do not
  revert, stage or amend anything).
- `REVIEW.md` round 2 scopes exactly 7 files changed in `dd78d22`
  (`NOTES.md`, web `sync/client{,.test}.ts`, worker `queue.py`, `consumer.py`,
  both worker tests) and records these two open SHOULD FIX items. All its
  NOTE items are optional and out of scope.
- `prompts/task-10.md` is the previous (round-1) fix prompt and is referenced by
  `REVIEW.md`. Do not edit or overwrite it.
- `NOTES.md` task 9 is checked, task 10 is unchecked. Live Gmail is still pending
  owner action.

---

## 1. Findings to fix

Only these two. `REVIEW.md` NOTE 1–8 (including `DEL STATUS_KEY` racing a
running batch, `outage_index` never escalating past 5 s, non-atomic
`HDEL`+`HSET`+`EXPIRE`, `mark_done` failure escaping the loop, malformed-payload
marker, missing tests for other paths, `validateRequestOutput` dead code) stay
out of scope. Do not "fix while here".

### FIX 1 — `SyncQueue.take()` can still lose a popped request

`worker/src/worker/queue.py` `take()` (lines 99–121): after `BLPOP` successfully
consumes a payload and the JSON validates, `self._call("delete", MARKER_KEY)`
(line 120) can raise `QueueUnavailableError`. The payload is already out of the
list and the parsed request is never returned, so `consumer.py` only logs the
class name and backs off — the request is gone while the marker stays until its
600 s TTL keeps the web button disabled.

Required behaviour:

- Wrap **only** the marker delete in `try/except QueueUnavailableError`. On
  failure, log the exception class name only (no URL, payload, id or error text)
  and **still return the parsed `SyncRequest`**. The marker then expires on its
  own (≤ 600 s) and the batch proceeds.
- A `BLPOP` failure must still raise `QueueUnavailableError` (unchanged). The
  malformed-payload discard behaviour is unchanged. Do not requeue-and-re-raise
  instead: the consumer's existing `mark_running` failure path already requeues
  when Redis is genuinely unavailable, and re-queueing here would double-push the
  payload.
- No new state, key or contract. No change to `requeue`, `mark_*`, `consumer.py`
  or `client.ts` for this finding.

### FIX 2 — the status TTL is optional, so self-healing is not guaranteed

`web/src/server/sync/client.ts` declares `expire?(key, seconds)` optional (lines
33–34) and calls `client.expire?.(...)` (line 108). A client object without
`expire` silently skips the TTL, which removes the guarantee the round-1 fix
exists for. The in-repo `status.test.ts` fake lacks the method, which is why it
was made optional.

Required behaviour:

- Make `expire(key: string, seconds: number): Promise<unknown>` **required** in
  the `SyncRedis` interface and call it unconditionally:
  `await client.expire(STATUS_KEY, QUEUED_STATUS_TTL_SECONDS)`.
- Implement a no-op `expire` in the `FakeRedis` in
  `web/src/server/sync/status.test.ts` (the review explicitly authorises this
  previously out-of-scope edit). The `FakeRedis` in `client.test.ts` already
  implements it.
- Keep `QUEUED_STATUS_TTL_SECONDS = 600`, the `DEL STATUS_KEY` before the queued
  `HSET`, the 600 s marker `NX EX`, and the exact
  `queued` / `already_queued` / `redis_unavailable` outcomes. Keep
  `validateRequestOutput` (NOTE 7, out of scope).

---

## 2. Scope — files that may be edited

Allowed:

- `worker/src/worker/queue.py`
- `worker/tests/test_queue.py`
- `web/src/server/sync/client.ts`
- `web/src/server/sync/client.test.ts`
- `web/src/server/sync/status.test.ts` (only the fake's `expire` method)
- `NOTES.md`

Verify only; do not edit:

- `worker/src/worker/consumer.py` and `worker/tests/test_consumer.py`
- `web/src/server/sync/status.ts`, `web/src/components/sync/SyncNowPanel.tsx`,
  `web/src/app/emails/page.tsx`
- `web/src/server/trpc/{contracts,root}.ts`, `web/src/server/trpc/routers/sync.ts`
- `web/src/server/db/schema.ts`, `web/drizzle/`
- worker `pipeline/db/run/config/cli/scheduler` and all
  Gmail/Ollama/extractor/filter/link/models/logging modules
- `docker-compose.yml`, both Dockerfiles, both `.dockerignore` files,
  `.env.example`, `README.md`, `SPEC.md`, `REVIEW.md`, `prompts/task-10.md`
- package manifests and lockfiles

No new dependency, no schema/migration change, no contract change, no
`emails.list`, no task-10 feature. Do not touch `.env` or `secrets/`.

---

## 3. Numbered steps

1. **Baseline.** Run `git status --short` and
   `git --no-pager log --oneline -10`. Read `REVIEW.md` SHOULD FIX 1–2,
   `worker/src/worker/queue.py` `take()`, `web/src/server/sync/client.ts`,
   `web/src/server/sync/client.test.ts` and
   `web/src/server/sync/status.test.ts`. Confirm both findings in the code, not
   just the review.

2. **FIX 1 (marker delete).** In `take()`, keep the parse/validation block as
   is; replace the bare `self._call("delete", MARKER_KEY)` with a guarded
   delete that logs `type(exc).__name__` only on `QueueUnavailableError` and
   continues to `return SyncRequest(...)`. Do not swallow the error silently;
   one short log line is enough.

3. **FIX 1 test** in `worker/tests/test_queue.py`, fakes only:
   - a fake whose `delete` raises `ConnectionError("cannot reach " + SENTINEL_URL)`
     still returns the parsed request from `take()` (same id/timestamp);
   - the log output contains the class name and neither the sentinel URL nor the
     payload;
   - `pushed` stays empty (no requeue) and the request list is otherwise
     unchanged; a following `take()` on a normal fake still works.
   Reuse the existing `FakeRedis` (it already accepts an `errors` mapping) and
   sentinels; do not add a dependency.

4. **FIX 2 (required TTL).** Make `expire` required in `SyncRedis`, call it
   without `?.`, and add the no-op `expire` to the `status.test.ts` fake. No
   other file implements `SyncRedis` (only the two test fakes and the real
   client cast).

5. **FIX 2 test** in `web/src/server/sync/client.test.ts`:
   - the happy path still asserts `expire` was called once with
     `{ key: STATUS_KEY, seconds: QUEUED_STATUS_TTL_SECONDS }`;
   - add a `failExpire` flag to the fake and assert that an `expire` failure
     returns `{ queued: false, reason: "redis_unavailable", requestId: null }`,
     deletes both `MARKER_KEY` and `STATUS_KEY`, never throws or exposes the
     failure text, and a later call can queue again;
   - keep the existing `lPush`/`hSet` failure and `already_queued` tests green.

6. **Run every check** in §4 in containers. Fix failures. Do not skip lint,
   build or the compose checks.

7. **Update `NOTES.md`** per §5, then report and end with `STOP`. Do not commit.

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

- Worker baseline is **173 passed, 11 skipped** (the 11 opt-in `test_db.py`
  cases stay skipped; do not enable them). Web baseline is **87 passed
  (13 files)**. Both must still pass, plus the new regressions.
- `--no-cache` on ruff is required because the image runs as a non-root user.
- Service lists must stay `db`, `migrate`, `web`, `worker` off-profile and add
  `redis`, `queue-worker` on-profile.
- Compose checks are `--quiet` / service names only. Never print a full
  `docker compose config`, `docker compose exec db env`, or `.env`.

### Optional Redis-only smoke (no worker)

Only if Docker and a browser are available; the two fixes are proven by the
fake tests. It re-checks that the queued hash still gets a TTL:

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
`state`/`requestId`/`queuedAt`. A second click must return "already queued".
Clean up with
`DEL jobtracker:sync:requests jobtracker:sync:queued jobtracker:sync:status`,
stop Redis, and leave `db`/`migrate`/`web` as you found them.

**Never** start the `worker` or `queue-worker` compose services: they mount
`secrets/` and would read the owner's real mailbox. No live Gmail, Ollama,
batch or `secrets/` mount in this session. If a check cannot run, say
"not run — <reason>"; never claim a pass.

---

## 5. Update NOTES.md, do not commit

Add a `## Review fix — take() marker loss and required status TTL` section with:

- the two findings and their fixes (guarded marker delete that still returns the
  request; `expire` now required and called unconditionally, with the
  `status.test.ts` fake updated);
- why the request is not re-queued in `take()` (the consumer's
  `mark_running`-failure requeue already covers a real outage; the marker TTL
  caps the disabled-button window);
- the regression tests added (worker marker-DEL failure with sentinels absent;
  web `EXPIRE` failure cleaning both keys and allowing a retry);
- a verification table with every command and its exact result, plus explicitly
  not-run items (no worker/queue-worker, no live Gmail/Ollama/secrets);
- the files touched and confirmation that `consumer.py`, `status.ts`,
  contracts, schema, migrations, compose binding and v1 paths are unchanged;
- confirmation that no `.env`/`secrets/` value was read or printed and nothing
  was committed.

Keep `### [x] 9` checked (behaviour restored, not extended), keep `### [ ] 10`
unchecked, and state plainly: **task 10 remains blocked until `REVIEW.md` SHOULD
FIX 1–2 are verified fixed and re-reviewed**; this session does not start task
10 and does not edit `REVIEW.md`.

Do not `git add` or `git commit`. If you believe a commit is required, stop and
report instead.

---

## 6. Report format

Reply with exactly this shape, short and factual:

```text
Review fix complete (REVIEW.md round 2, SHOULD FIX 1-2).

Fixed:
- take() marker-delete failure no longer drops the request.
- Status TTL is required and always applied.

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
Task 10: BLOCKED until REVIEW.md SHOULD FIX 1-2 are closed and re-reviewed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP
