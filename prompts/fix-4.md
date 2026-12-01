# Fix 4 — the worker never commits, so no synced job ever reaches the web app

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `SPEC.md` §7 (especially "Persist in one
transaction per email"), `worker/src/worker/db.py`, `worker/src/worker/pipeline.py`,
`worker/src/worker/run.py`, `worker/tests/test_db.py` and `NOTES.md` (Current status)
before editing anything.

## Baseline

- `git status` shows only `REVIEW.md` modified (a reviewer artifact) plus this
  untracked `prompts/fix-4.md`; otherwise the tree is clean.
  `git --no-pager log --oneline -10` shows HEAD `d1c5259`
  ("feat: implement draft creation and preview functionality").
- `REVIEW.md` (task 10, round 3) has **no BLOCKER and no open SHOULD FIX** — only
  optional NOTEs. So this is **not** a review-driven fix; it is a defect found in the
  live database while diagnosing "no email is getting synced".
- Tasks 1–9 are committed. Task 10 is implemented and committed (`d1c5259`) but its
  checkbox stays unchecked pending the owner's live Gmail verification. **Do not
  redo task 10 and do not touch the drafts feature.**
- Do not "fix" the task-10 REVIEW NOTEs, do not add any task beyond this fix.

## Symptom and evidence (already gathered, do not repeat destructively)

The worker reports a successful batch but the database stays empty:

- Last real batch: `fetched=163 … jobs_inserted=320 jobs_updated=130 duration=1991.98s`.
- `jobs.stats` and `psql` both show `count(*) = 0` for `jobs`, `processed_emails` and
  `status_history`.
- `pg_stat_user_tables` for `jobs`: `n_tup_ins=334`, `n_tup_del=11`, `n_dead_tup=0`,
  `relpages=14`. The rows were inserted and never committed; there was no DELETE or
  TRUNCATE.
- `pg_stat_activity` shows a worker connection **"idle in transaction"** immediately
  after `INSERT INTO processed_emails`.
- Read-only probe inside the worker image:

  ```text
  autocommit = False
  status at open = IDLE
  after SELECT = INTRANS          # implicit transaction begins
  after transaction() = INTRANS   # savepoint only, still no commit
  close -> rollback
  ```

- `grep` over `worker/src/worker` finds **no** `commit()`, `rollback()` or
  `autocommit` anywhere.

## Root cause (state this in NOTES.md)

`JobStore.conn` uses `psycopg.connect(...)` with the default `autocommit=False`. The
pipeline's first statements are SELECTs (`list_retryable_failed_ids`, `is_processed`),
so psycopg opens an implicit transaction. `Connection.transaction()` then sees an
active transaction and creates a **savepoint** instead of issuing `BEGIN/COMMIT`. On
exit it only releases the savepoint, so nothing is ever committed; `run_batch`'s
`finally: store.close()` rolls the whole batch back. The counts in the log come from
in-memory `BatchReport` fields, which is why the batch looks successful.

`worker/tests/test_db.py` missed it because the fixture calls `store.conn.commit()`
manually and every assertion reads through the **same** connection, so uncommitted
rows look correct. The web app reads through a different connection, which is why the
UI is empty.

## Goal

Every worker write that is supposed to persist is committed, and a job upserted by a
batch is visible from a **second** connection as soon as the batch (or the per-email
transaction) finishes. Preserve the intended semantics: **one transaction per email**
(`SPEC.md` §7), per-email isolation, idempotent upserts, the link-conflict savepoint,
and transient errors leaving no ledger row.

## Scope — files that may be edited

- `worker/src/worker/db.py` — connection/transaction behaviour and its module
  docstring only. Keep every SQL string, the upsert/fill-empty rules, the
  link-conflict fallback, retry and dedupe logic unchanged.
- `worker/tests/test_db.py` — add the regression tests described below; keep the
  existing `task4-<uuid>-` prefix and prefix-scoped cleanup rules.
- `NOTES.md`

Verify only; do not edit unless a real defect blocks this fix, in which case stop and
report:

- `worker/src/worker/{pipeline,consumer,scheduler,run,cli,config}.py`,
  `worker/src/worker/{gmail_client,ollama_client,extractor,filter,link,models,logging_setup}.py`
- `worker/tests/**` other than `test_db.py`, `worker/requirements*.txt`,
  `worker/Dockerfile`, `worker/pyproject.toml`
- `web/**`, `docker-compose.yml`, `docker-compose.drafts.yml`, both Dockerfiles,
  both `.dockerignore` files, `.gitignore`, `scripts/**`, `secrets/**`, `.env`
- `web/drizzle/**`, `web/src/server/db/schema.ts`
- `REVIEW.md`, `prompts/**`

## Hard rules

- **Never read, print, grep, hash, copy or list anything under `secrets/`, and never
  read or print `.env`.** Never run `scripts/gmail_auth.py` or
  `scripts/gmail_compose_auth.py`. Never start the `worker` or `queue-worker` compose
  services and never run a real Gmail or Ollama call.
- **No schema, migration or dependency change.** `jobs.draft_id` and every table
  already exist; do not add a migration, a `runs` table or an npm/pip package.
- **No behaviour change beyond persistence.** Do not change retry counts, lookback,
  filtering, extraction, logging, the queue protocol or the web app.
- **No commit.** Do not `git add`, `git commit` or amend. Leave everything
  uncommitted. Do not edit `REVIEW.md`.
- Never log or print a connection string, password, token, email address, subject,
  body or full SQL result. Log only exception class names.

## Design (follow this)

1. In `JobStore.conn`, connect with **`autocommit=True`** (keep
   `row_factory=dict_row`). Rationale: `with self.conn.transaction()` then issues a
   real `BEGIN … COMMIT`; `mark_processed()` outside a transaction commits
   immediately; no connection sits "idle in transaction" between emails.
2. Leave `_process_one`'s `with store.transaction():` unchanged — it must remain
   exactly one transaction per email covering the job upserts **and** the `ok`
   ledger row, so an email is never half-persisted.
3. Leave `upsert_jobs`'s own `with self.conn.transaction()` unchanged. It must work
   both nested (savepoint inside the per-email transaction) and standalone (real
   transaction, as the tests call it). The `jobs_link_unique` fallback must still
   roll back cleanly and continue.
4. Do **not** add explicit `conn.commit()` calls in the pipeline or the store. Do not
   convert the store to a connection pool.
5. Update the `db.py` module docstring to say the connection is autocommit and that
   the per-email transaction is explicit.
6. Check the existing `store.conn.commit()` calls in `test_db.py`: under autocommit
   they should be harmless no-ops (psycopg 3 returns early when the connection is
   IDLE). Remove them only if they actually raise; do not otherwise rewrite the
   tests.

## Regression tests (in `worker/tests/test_db.py`, opt-in)

Both must use the existing `task4-<uuid>-` prefix and clean up only their own rows.

1. `test_mark_processed_is_visible_to_second_connection` — call
   `store.mark_processed(email_id, "skipped")`, then open a **new**
   `psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)` and assert the
   row exists with `status='skipped'`. Close the second connection in `finally`.
   Never print the URL.
2. `test_run_batch_persists_jobs_visible_to_second_connection` — call
   `run_batch(_settings(), gmail=FakeGmailClient([email_id], {email_id: raw_email(email_id)}),
   store=None, extract_fn=lambda _body: extraction)` so `run_batch` owns and **closes**
   its own store, exactly like production. Then, from a second connection, assert the
   job row exists for that `email_id` and the `processed_emails` row has
   `status='ok'` (plus exactly one `status_history` row for a new job).

Test 2 must **fail on the current code** (0 rows from the second connection) and pass
after the fix. Record that before/after result in `NOTES.md`; it is the proof that the
defect was real.

## Numbered steps

1. **Baseline (read-only).** Run `git status` and
   `git --no-pager log --oneline -10`. Read the files listed at the top and
   `worker/tests/fakes.py`.
2. **Write test 2 first**, run it against the current code with the opt-in DB command
   in §Tests, and confirm it fails with 0 visible rows. Keep that failure output
   (class/assertion only) for NOTES.
3. **Apply the fix**: `autocommit=True` in `JobStore.conn` + docstring update.
4. **Add test 1**, then run the whole opt-in DB suite; all existing cases plus the two
   new ones must pass.
5. **Offline suite and linters** (see §Tests). Fix any real failure; do not skip lint
   or format.
6. **Sanity check the queue consumer is unaffected**: its unit tests
   (`tests/test_consumer.py`, `tests/test_scheduler.py`, `tests/test_run.py`) are part
   of the offline run and must stay green. Do not start the real consumer.
7. **Update `NOTES.md`** per §NOTES, then report and end with `STOP`. Do not commit.

## Tests to run (Windows PowerShell, from the repo root)

Offline (worker image only; never host Python):

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Baseline: **173 passed, 11 skipped**; the 11 opt-in DB cases stay skipped.

Opt-in Postgres cases (the only place the fix can be proven):

```powershell
docker compose up -d db
docker compose build worker
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db
```

Baseline: **11 passed**; after this fix expect **13 passed** (11 + the 2 new tests).
`docker compose run` applies the worker service's `secrets/` mounts; the tests never
open those paths. Do not `cat`, `ls`, hash or modify anything under `secrets/`, and
never print the connection string.

Explicitly **not** run:

- No real batch, no `worker`/`queue-worker` compose service, no Gmail or Ollama call,
  no auth helper, no `secrets/` access, no `.env` read.
- No web checks (no web file changes), no schema/migration check beyond confirming
  they are unchanged, no `docker compose down -v`.
- Do not delete or repair the currently empty tables; they are expected to be empty
  until the owner re-runs a sync after this fix.

## Update NOTES.md, do not commit

Add a `## Session notes — fix 4 (worker commits)` section with:

- the root cause in two or three sentences (implicit transaction → `transaction()`
  becomes a savepoint → `close()` rolls back) and the evidence numbers from this
  prompt plus the new before/after test result;
- why the existing DB tests missed it (same connection, manual commit in the fixture);
- files edited, confirmation that `pipeline.py`, the consumer/scheduler, the SQL,
  schema, migrations, dependencies, the web app and the task-10 drafts feature are
  unchanged;
- every command and exact result (offline, ruff, format, opt-in DB before/after);
- confirmation that no `.env`/`secrets/` value was read or printed, no live Gmail or
  Ollama call ran, and nothing was committed;
- the follow-up for the owner: rebuild/restart the worker and run one sync, then the
  jobs appear on `/`; task 10's live draft verification stays pending owner action and
  is **blocked until jobs actually persist**.

Update "Current status" accordingly: tasks 1–9 complete; fix 4 applied; task 10
implemented but unchecked pending live owner verification. Do not edit `REVIEW.md`,
do not commit.

## Report format

Reply with exactly this shape, short and factual:

```text
Fix 4 complete (worker commits).

Root cause: <one line>
Fix: <one line>

Files:
- edited: <paths>

Verification:
- regression test before fix: <failed — 0 rows from second connection>
- offline pytest: <N passed, N skipped>
- ruff check: <pass/fail>
- ruff format --check: <pass/fail>
- opt-in DB pytest: <N passed>
- pipeline/consumer/scheduler unchanged: <yes/no>

NOTES.md: updated, not committed.
Live batch: not run — owner action (rebuild/restart worker, run one sync).
Task 10 checkbox: unchanged (unchecked).
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Never include
`.env` values, connection strings, token contents, email data or long logs.

STOP
