# Review - working-tree fix 4 (worker commits) vs d1c5259

Changes: `worker/src/worker/db.py` (autocommit + docstring), `worker/tests/test_db.py`
(+2 opt-in DB tests), `NOTES.md`; untracked `prompts/fix-4.md` (task input) and this
`REVIEW.md`. No docker/python/node/npm/pip ran, so the `NOTES.md` results are unverified.

## BLOCKER

None. `autocommit=True` is the right fix: `Connection.transaction()` now issues a real
BEGIN/COMMIT, nested calls become savepoints, and `mark_processed` outside a transaction
commits immediately. `pipeline._process_one` still wraps the job upserts and the `ok`
ledger row in one real transaction, so an email is never half-persisted.

## SHOULD FIX

None.

## NOTE

1. `worker/tests/test_db.py` 341-370: `test_run_batch_persists_jobs_visible_to_second_connection`
   uses `store=None`, so `run_batch` also processes retryable rows from the shared DB.
   `FakeGmailClient.get_message` returns `None` for unknown ids and `_process_one` does not
   guard, so a pre-existing `processed_emails(status='failed', attempts < 3)` row would
   crash the batch and fail the test. Pre-existing pattern in `_fake_run`; safe only on the
   prompt's empty DB. Consider making the fake raise `GmailMessageNotFoundError` for
   unknown ids, or assert no retry rows in the fixture.
2. `worker/tests/test_db.py` 325-338: the new visibility test covers `mark_processed("skipped")`
   only. The `"failed"` path (whose attempts/retry ledger the bug also broke) has no
   cross-connection test; existing tests assert it through the same connection.
3. `worker/tests/test_db.py` 65, 137, 147, 175, 217, 231: `store.conn.commit()` is now a
   no-op under autocommit (psycopg 3 no-op behavior; unverified here, NOTES reports 13
   passed). The prompt says leave them; harmless but misleading.
4. `worker/src/worker/db.py` 102: the fix relies on psycopg 3 `Connection.transaction()`
   starting a real transaction in autocommit mode and `commit()` being a no-op when idle.
   Both match the docs; no test asserts the absence of "idle in transaction", only the
   resulting row visibility.
5. `NOTES.md` fix-4 section: counts are internally consistent (`1 failed, 184 deselected`
   before; `13 passed, 173 deselected` after; offline `173 passed, 13 skipped`) but
   **unverified** here. The `assert 0 == 1` proof is an assertion, not a connection-state
   capture.
6. Scope: `worker/src/worker/db.py`, `worker/tests/test_db.py`, `NOTES.md` are the allowed
   edit list. `prompts/fix-4.md` is untracked task input; `REVIEW.md` is the reviewer
   artifact. No `pipeline.py`, consumer/scheduler, SQL, schema, migration, dependency, web
   or drafts file changed.

## Verified by inspection

- **Fix correctness:** `_process_one`'s `with store.transaction()` is now a real
  BEGIN/COMMIT; `upsert_jobs`'s nested `transaction()` is a savepoint there and a real
  transaction standalone; the `jobs_link_unique` fallback rolls back cleanly and continues;
  `mark_processed` outside a transaction commits.
- **Spec invariants unchanged:** SQL strings, fill-empty upserts (never `status`, `notes`,
  `applied_at`, `draft_id`), fixed lookback, retry `< 3`, per-source dedupe, and the
  transient-no-ledger / invalid-LLM-failed paths are untouched. Re-running a batch still
  filters via `is_processed` and idempotent upserts, so no duplicate jobs/history.
- **Privacy/secrets:** no new logging; tests use only fake `example.com`/`linkedin.com`
  data and print no rows; the second connection reads `os.environ["DATABASE_URL"]` as
  instructed and never prints it; no `.env`/`secrets/` access; `.gitignore`/`.dockerignore`
  unchanged; the worker remains `gmail.readonly`.
- **Failure isolation:** per-email Gmail/extraction errors still return early, and the real
  per-email transaction means a DB error rolls that email back (DB failures still abort the
  batch, as documented).

**Verdict: SAFE TO COMMIT.**

STOP
