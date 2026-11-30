# Review — sync queue status/enqueue hardening (working tree vs 022e961)

Scope: the 7 modified files (`NOTES.md`, web `sync/client{,.test}.ts`, worker
`queue.py`, `consumer.py`, both tests); no untracked files. Read-only review: no
docker/python/node/npm/pip was run, so every test/lint/build/smoke result recorded in
`NOTES.md` is **unverified**. The task-9 fix prompt is `prompts/task-10.md`.

## BLOCKER

None. All five findings are substantially addressed; no privacy, secret, ledger,
upsert, dedupe or scope regression found.

## SHOULD FIX

1. **`worker/src/worker/queue.py` `take()` 99-121 — a popped request can still be
   lost.** After `BLPOP` succeeds, `DEL MARKER_KEY` at line 120 can raise; the payload
   is then discarded and `consumer.py` 104-108 only logs. FIX 5's `requeue` covers
   `mark_running` failures, not this one. Fix: catch the marker-delete failure and
   still return the parsed request (the marker expires in 600 s), or requeue before
   re-raising. Add a test where `delete` fails and the request is still processed.
2. **`web/src/server/sync/client.ts` 33-34,108 — the TTL is optional, not required.**
   `client.expire?.(...)` silently skips the TTL when a client lacks the method, which
   removes the self-healing guarantee the fix exists for; the in-repo
   `status.test.ts` fake lacks `expire`, which is why it was made optional. Fix: make
   `expire` required and implement it in every fake (coordinate the out-of-scope
   `status.test.ts` edit), or throw a typed error instead of `?.`.

## NOTE

1. `client.ts` 106 `DEL STATUS_KEY` can erase an in-progress batch's `running` state,
   because `take()` already removed the marker. A second API request during a run shows
   `queued` until `mark_done` overwrites it; data stays safe through pipeline dedupe.
2. `consumer.py` 65 resets `outage_index` before `mark_running`, and 75-76 increments
   it only after the backoff; repeated `mark_running` failures therefore always wait
   `backoff_seconds[0]` (5 s) and never escalate to 30 s.
3. `queue.py` `mark_running`/`mark_failed` issue separate `HDEL` + `HSET` + `EXPIRE`
   calls; a crash between them leaves a partially cleared hash with no refreshed TTL.
   A pipeline/MULTI would make each transition atomic.
4. `consumer.py` 90: a `mark_done` failure after a successful batch escapes to the
   outer handler; the request is consumed and the status stays `running` until TTL.
   Data is already committed, but the panel can show a stale running state.
5. `queue.py` `take()` 109/118 discards malformed payloads without deleting the marker,
   so a bad request blocks the button until the 600 s marker TTL (pre-existing).
6. Tests exercise real control flow through fakes, but none covers the `take()`
   marker-DEL failure, web `EXPIRE` failure (`FakeRedis` only fakes `failPush`/
   `failHSet`), `DEL STATUS_KEY` failure, or `mark_done` failure. The camelCase parity
   test hardcodes the web field set instead of running the real `parseSyncStatus`.
7. `client.ts` 47-55 casts node-redis to `SyncRedis`; the runtime shape of variadic
   `del` and `expire` is unverified by tests (only `NOTES`' manual smoke). The unused
   `validateRequestOutput` remains dead code.
8. No test proves a requeued request followed by a second enqueue cannot double-run;
   accepted as harmless because pipeline dedupe/ledger are unchanged, but it is
   untested in this diff.

## Verified by inspection

- **Privacy:** the request payload is `{request_id, requested_at}`; status holds only
  ids, timestamps, state, counts and a class name. `consumer.py`/`queue.py` log class
  names only; `QueueUnavailableError` drops the original text. Tests assert their body
  and URL sentinels stay out of hash/events/logs.
- **Secrets/scope:** no `.env`, `secrets/`, `.gitignore`, `.dockerignore`, compose or
  Dockerfile change. `.gitignore` still covers `.env`, `secrets/*`, `credentials.json`,
  `token*.json`; `worker/.dockerignore` still excludes `.env`/`secrets`. Gmail scope is
  still `gmail.readonly` only in `scripts/gmail_auth.py` and `gmail_client.py`.
- **Spec:** `pipeline.py`, `db.py`, `gmail_client.py` and the schema are untouched by
  this diff. The current code still has the fixed lookback, no ledger row on transient
  errors, `attempts + 1` on invalid output, fill-empty-only upsert that never writes
  `status`/`notes`/`applied_at`/`draft_id`, the link-conflict savepoint, and per-source
  dedupe keys. No regression from this change.
- **Idempotency/isolation:** `requeue` re-runs `run_batch` only when `mark_running`
  failed *before* a batch, so no duplicate work; pipeline dedupe/ledger unchanged.
- **Scope:** all 7 modified files are on the allowed list in `prompts/task-10.md` §2;
  no file outside it changed.

**Verdict: FIX FIRST.**
