# Review — task-9 changes since 5db735d

Scope: working-tree changes since HEAD (compose/env/docs/SPEC/README, worker
`config/cli/run/requirements`, web `contracts/root/emails` + package manifests,
and new `worker/src/worker/{queue,consumer}.py`, `worker/tests/test_{queue,consumer,cli}.py`,
`web/src/server/{sync/*,trpc/routers/sync.ts}`, `web/src/components/sync/SyncNowPanel.tsx`).
Read-only review: no docker/python/node/npm/pip run, so NOTES' test, lint, build,
compose and Redis smoke results are **unverified**.

## BLOCKER
None. No privacy, secret, scope, ledger/upsert or dedupe regression found.

## SHOULD FIX
1. **Partial enqueue leaves a permanent `queued` state and a dead button.**
   `web/src/server/sync/client.ts` `requestSync` (101-116) does `hSet` then
   `lPush`; if `lPush` fails the catch deletes only the marker. The status hash
   stays `state=queued` with no request in the list, and
   `SyncNowPanel.tsx` 74-75 disables the button while queued — the UI deadlocks
   until another API call or manual key deletion. Fix: on any failure delete
   `jobtracker:sync:status` or write `state: "failed"`.
2. **`queued`/`running` status is never cleared.** The status hash has no TTL
   (`queue.py` `mark_*`; both writers) and nothing resets it when the consumer
   never starts or dies before `mark_running`. The documented smoke step "start
   redis only, then Sync now" leaves the button disabled forever. Fix: set a TTL
   on the status hash and/or treat `queued` as stale when the marker/request is
   gone or older than the TTL.
3. **`mark_running`/`mark_failed` keep stale fields.** `worker/src/worker/queue.py`
   99-109 and 130-139 do not clear `runId`, `finishedAt` or the count fields.
   A failed run therefore displays the previous successful run's run id and
   counts, and `mark_running` pairs a new `startedAt` with the old `finishedAt`.
   Fix: `hdel` stale fields or rewrite the whole hash once per state.
4. **SIGTERM during retry backoff leaves state `running`.** `consumer.py` 81-84
   breaks the attempt loop without `mark_failed`, then the outer loop exits;
   the panel stays disabled. Fix: on stop, `mark_failed("ShutdownInterrupted")`
   (or reset to idle) before returning.
5. **A taken request can be lost silently.** `queue.py` 96-97 deletes the marker
   after `BLPOP`, then `consumer.py` 66 calls `mark_running`; if that raises the
   request is gone with no status write. Fix: re-push the payload or mark the
   request failed when `mark_running` fails.

## NOTE
1. `consumer.py` 77-90: `mark_done`/`mark_failed` sit in the `else`/post-loop
   position, so a non-`QueueUnavailableError` there escapes `serve_queue` and
   exits; an empty injected `backoff_seconds` also raises `IndexError`.
2. `client.ts` 77-86 resets `cached = null` without `close()`, and two concurrent
   first calls can each open a connection; the abandoned client leaks until GC.
3. `client.ts` 128-131 `validateRequestOutput` is unused dead code.
4. `SyncNowPanel.tsx` 71-73/101 shows "Queue unavailable" before the first status
   fetch because `available` defaults to `false` — a misleading flash.
5. Tests: real behaviour is exercised with fakes, but there is no test for the
   `hSet`-failure path, stale-field clearing, SIGTERM mid-retry, or that a hash
   written by `SyncQueue` parses through `parseSyncStatus` (fixtures are hand
   written, so a cross-language key mismatch would pass both suites).
6. Runtime shape of node-redis v6 `set({condition, expiration})` is unverified
   from code: the real client is cast `as unknown as SyncRedis` (client.ts 52),
   so typecheck cannot catch an API mismatch. Only NOTES' manual smoke claims it
   worked.
7. `prompts/task-9.md` is untracked; it is the workflow prompt, not app code — no
   scope violation, but it should not be committed with the feature.

## Verified by inspection
- Privacy/secrets: queue payload is `request_id` + timestamp; status stores only
  ids, timestamps, counts, state and an exception class name; `queue.py`/
  `consumer.py` log class names only and `QueueUnavailableError` drops the
  original text; no `.env`/`secrets/` content, ignore rules, Gmail scope or
  compose bindings changed. `db`/`worker`/`queue-worker` stay unpublished and
  `web` stays `127.0.0.1`.
- Idempotency/spec: pipeline, SQL, ledger, fill-empty upsert and link-conflict
  handling are untouched; consumer retries `run_batch`, which the pipeline's
  dedupe key and ledger make idempotent. Per-email isolation unchanged.
- Compose: `queue-worker` overrides `CMD` (the worker image has no ENTRYPOINT),
  so `python -m worker --queue` starts, and `redis` has a healthcheck for
  `service_healthy`.
- Scope: every modified/created app file is on the task-9 allowed list.

FIX FIRST
STOP
