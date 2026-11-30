# Review — take() marker loss + required status TTL (working tree vs dd78d22)

Scope: 6 modified files (`NOTES.md`, `web/src/server/sync/{client,client.test,status.test}.ts`,
`worker/src/worker/queue.py`, `worker/tests/test_queue.py`) plus untracked
`prompts/fix-3.md`. Read-only review: no docker/python/node/npm/pip was run, so all
test/lint/build/smoke results in `NOTES.md` are **unverified**.

## BLOCKER

None.

## SHOULD FIX

None. The two open items from the previous review are correctly addressed:

- `queue.py` `take()` 120-125 now guards only the marker `DEL`, logs the class name,
  and still returns the parsed request; `BLPOP` errors still raise and malformed
  payloads are still discarded.
- `client.ts` 33,107 makes `expire` required and calls it unconditionally;
  `status.test.ts` adds the no-op fake method the prompt authorised.

## NOTE

1. `prompts/fix-3.md` is untracked workflow material, not application code. It
   contains no secrets, but do not commit it with the feature (same as the earlier
   prompt files).
2. `queue.py` `take()` 120-125: when the marker `DEL` fails, the marker survives for
   up to 600 s while the batch still runs. After a successful batch the status says
   `done` but a later `sync.request` still returns `already_queued`; the panel may look
   enabled yet do nothing. This is the accepted trade-off in the prompt, but a
   best-effort marker delete after `mark_done`/`mark_failed` (or exposing marker state)
   would remove the mismatch.
3. No test covers the post-failure marker window; the new worker test proves only that
   the payload is returned and the warning is content-free. A test asserting the fake
   marker is still set after the failed `DEL` would document the 600 s blocked window.
4. Round-1 NOTE items 1-8 that the prompt left out of scope remain: `DEL STATUS_KEY`
   racing a running batch, `outage_index` never escalating past 5 s, non-atomic
   `HDEL`+`HSET`+`EXPIRE`, `mark_done` failure escaping the loop, malformed-payload
   marker handling, `validateRequestOutput` dead code, and the fake-only nature of the
   node-redis contract. Not regressions; still open.
5. `client.ts` still casts node-redis to `SyncRedis`, so the runtime shape of variadic
   `del` and `expire` is **unverified** by tests (only `NOTES.md`'s manual smoke).
6. The new web `EXPIRE`-failure test checks both keys are deleted and a later enqueue
   succeeds; it does not assert the `DEL STATUS_KEY` failure path (the fake's `del`
   never fails). Minor gap.

## Verified by inspection

- **Privacy:** the only new log is `type(exc).__name__`; the tests assert the URL,
  payload and request id stay out of the log. No body, subject, snippet or address is
  read, written or logged in this diff; nothing new leaves the machine.
- **Secrets:** no `.env`, `secrets/`, `.gitignore`, `.dockerignore`, compose or
  Dockerfile change; the root ignore file still covers `.env`, `secrets/*`,
  `credentials.json`, `token*.json`, and `worker/.dockerignore` still excludes
  `.env`/`secrets`. Gmail scope remains `gmail.readonly` only.
- **Spec:** `pipeline.py`, `db.py`, `gmail_client.py`, schema and migrations are
  untouched by this diff. Current code still has the fixed lookback, no ledger row on
  transient errors, `attempts + 1` on invalid output, fill-empty-only upsert that never
  writes `status`/`notes`/`applied_at`/`draft_id`, the link-conflict savepoint, and
  per-source dedupe keys.
- **Idempotency/isolation:** `take()` does not requeue, so no double push; the existing
  `mark_running` requeue and pipeline dedupe/ledger are unchanged. Failure isolation
  and per-email processing are untouched.
- **Scope:** all 6 modified files are on the allowed list in `prompts/fix-3.md` §2;
  `status.test.ts` changed only by the authorised fake `expire` method. No
  out-of-scope application file changed.
- **Tests:** the new cases exercise real control flow through fakes (marker-DEL
  failure returns the request; EXPIRE failure cleans both keys and allows retry), not
  assertions that pass regardless. Execution results remain unverified here.

**Verdict: SAFE TO COMMIT.**
