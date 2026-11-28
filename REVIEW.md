# Task 4 Review

Scope: uncommitted task-4 changes vs SPEC.md at HEAD d96db91. Read-only; tests
were not run (pytest/docker prohibited), so NOTES.md's pass counts are unverified.

## BLOCKER

1. **No commit: all DB writes are rolled back.** `worker/src/worker/db.py`
   `JobStore.conn` (92-96) uses psycopg's default `autocommit=False`;
   `close()` (98-101) calls `conn.close()`, which rolls back the open
   transaction. `pipeline.run_batch` runs `list_retryable_failed_ids` (128)
   and `is_processed` (139) before any write, so the implicit transaction is
   already open and each `with store.transaction()` (pipeline.py 91-93) is
   only a SAVEPOINT. Jobs, status_history, processed_emails and attempts
   increments are never persisted in production (SPEC §7.2 step 6, §5.1).
   Fix: connect with `autocommit=True` so `with conn.transaction()` is a real
   per-email transaction and single ledger statements commit, or commit
   explicitly after each `_process_one` outcome. Do not commit in `close()`;
   it must roll back on abort.

2. **DB tests mask the missing commit.** `worker/tests/test_db.py`
   `test_double_run_inserts_one_job_and_one_history_row` (248-266) and
   `test_invalid_extraction_three_times_then_permanent` (269-282) reuse one
   `JobStore`/connection and read through the same uncommitted transaction;
   the fixture commits only cleanup (63). They pass with zero durable rows.
   Fix: `store.close()`, open a fresh `JobStore`, and assert from the new
   connection between runs; add a regression test that closes after
   `run_batch` and still sees the job and ledger rows.

## SHOULD FIX

3. **Attachment bodies can replace the email body.**
   `worker/src/worker/gmail_client.py` `_walk_parts` (91-105) skips an
   attachment's own body but still recurses into its children (103). A
   `message/rfc822` attachment's nested `text/plain` has no filename, so it
   is appended to `plain` and can win `plain[0]` (253). Fix: stop descending
   when `part.get("filename")` is set or the mime is `message/rfc822`; add a
   test with an attached `.eml` before the real body.

4. **Gmail auth failures are untested.** `_build_service` (138-175) handles
   unreadable/invalid token, failed refresh and invalid credentials, but
   `worker/tests/test_gmail_client.py` only injects a fake service. These are
   the startup errors SPEC §8 requires. Fix: monkeypatch
   `Credentials.from_authorized_user_file` and `build`, assert
   `GmailAuthError`, and assert the message never contains token contents.

## NOTE

5. `_strip_html` (81-88) joins `parser.chunks` with `""` before splitting, so
   adjacent inline tags merge words (`<b>Apply</b><b>Now</b>` -> `ApplyNow`).
   Fix: append a space on tag boundaries or join chunks with a space.

6. `list_message_ids` (203-232) has no repeated-`nextPageToken` guard. If the
   API repeats a token while every id is skipped, the loop never ends. Fix:
   track seen tokens and break or raise a transient error on a repeat.

7. `run_once` (`worker/src/worker/run.py` 26-30) catches only
   `psycopg.OperationalError`; schema/query errors escape as tracebacks. The
   exit code is still non-zero, but log the class as a run-level DB failure.
   Fix: catch `psycopg.Error` (or `DatabaseError`).

8. `get_message` (238) uses `format="full"` while SPEC §7.2 step 3 says
   `format='metadata'`; metadata cannot return a body, so the deviation is
   necessary, but NOTES.md does not record it. Fix: document the deviation
   (or amend SPEC) instead of reverting.

## Verified

- Privacy: logs/errors contain no bodies, subjects or addresses; DB writes only
  schema fields (including the intended `apply_email`), never sender/subject/
  body; extractor errors are class + pydantic loc/msg, truncated.
- Secrets: `.env`/`secrets/` untouched; `.gitignore`/`.dockerignore` intact;
  no cloud calls; Gmail scope is `gmail.readonly` only.
- Scope: changed files match the task-4 list; no SPEC, web or Dockerfile edits.
- Unverified: NOTES.md test counts; live OAuth/token refresh.

FIX FIRST
