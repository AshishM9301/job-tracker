# Fix 9 — task-11 review BLOCKERs (production) + SHOULD FIX resolution

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `REVIEW.md` (fix-8 review),
`NOTES.md` (fix-8 session note and Current status),
`worker/src/worker/db.py` (`_UPDATE_BY_LINK_SQL`, `upsert_jobs`,
`apply_email_status`, `_advance_status`), `worker/src/worker/status.py`, and the
task-11 / fix-8 tests in `worker/tests/test_db.py` before editing anything.

## Baseline

- `git status` shows the **uncommitted fix-8 working tree**: `M NOTES.md`,
  `M REVIEW.md`, `M worker/tests/test_db.py`, `?? prompts/fix-8.md`. HEAD is
  `513007c` ("feat: add processed_emails table and related functionality").
- Fix 8 is uncommitted and must stay that way. Do not stage, commit, revert or
  rewrite any of it. You are adding a production fix on top of that tree.
- `REVIEW.md` (fix 8) verdict is **FIX FIRST**: **2 BLOCKERs**, **2 SHOULD FIX**,
  6 NOTEs. The NOTEs are **out of scope**; do not implement them. Do not edit
  `REVIEW.md`.
- **The next implementation task is blocked until these items are fixed and the
  owner re-reviews.**
- Task 10 is already implemented and committed (`d1c5259`); its unchecked box is
  only for the owner's live draft verification. **Do not touch the drafts
  feature.**

## The findings

### BLOCKER 1 — `apply_email_status` step 3 raises `KeyError: 'company'`

`worker/src/worker/db.py`, inside `apply_email_status`, the normalized-company
branch (around line 305) executes:

```python
cur.execute(
    "SELECT id, status FROM jobs WHERE lower(title) = lower(%s) "
    "LIMIT 50 FOR UPDATE",
    (job.title,),
)
normalized = normalize_company(job.company)
matches = [
    candidate
    for candidate in cur.fetchall()
    if normalize_company(candidate["company"]) == normalized
]
```

The SELECT returns only `id, status`, but the comprehension reads
`candidate["company"]`. Every normalized-company match raises
`KeyError: 'company'`; the exception escapes the per-job savepoint, rolls back
the email and aborts the batch. This is the acceptance path
(`Wafer Technologies` vs `Wafer Technologies Pvt Ltd`), so automatic status is
broken.

### BLOCKER 2 — untyped parameters in `_UPDATE_BY_LINK_SQL`

`worker/src/worker/db.py`, `_UPDATE_BY_LINK_SQL` (around lines 52-64), the
`updated_at` CASE compares bare parameters:

```sql
WHEN (location IS NULL AND %s IS NOT NULL)
  OR (apply_email IS NULL AND %s IS NOT NULL)
  OR (link IS NULL AND %s IS NOT NULL)
```

Postgres cannot infer the type of a bare parameter used only in `IS NOT NULL`,
so the link-conflict fallback raises
`IndeterminateDatatype: could not determine data type of parameter $4` and
aborts the email. This breaks the "link conflict never fails the email" rule.
The three `COALESCE(column, %s)` parameters and the `WHERE link = %s` parameter
infer their type from the column and are not the defect.

### SHOULD FIX 1 — the fix-8 test is unverified

The fix-8 rewrite of
`test_status_transitions_are_forward_only_and_ambiguity_is_ignored` is logically
correct, but the targeted DB test still fails on BLOCKER 1 before any assertion.
Keep the task-11 SHOULD FIX open until BLOCKER 1 is fixed and the targeted test
passes. No further test rewrite is expected.

### SHOULD FIX 2 — the default suite cannot catch DB-coupled defects

`apply_email_status` has no DB-independent test, so the `369/19` offline run
cannot catch BLOCKER 1 (or BLOCKER 2). The review accepts either a unit-level
test with fake cursor/rows **or** making the opt-in DB suite a release gate.
This session takes the **release-gate** option: the matching path is inherently
DB-coupled and the opt-in suite already covers the acceptance path and the
ambiguity case, so document and enforce the gate instead of adding a brittle
fake-SQL test.

## Required fixes

### 1. BLOCKER 1 (production, minimal)

In `apply_email_status`, add `company` to the normalized-company SELECT so it
matches what the comprehension reads:

```python
cur.execute(
    "SELECT id, status, company FROM jobs WHERE lower(title) = lower(%s) "
    "LIMIT 50 FOR UPDATE",
    (job.title,),
)
```

Do **not** change the matching order, the dedupe/exact/normalized branches, the
`LIMIT`, the `FOR UPDATE`, the ambiguity rule (`len(matches) > 1` does
nothing), the transition rules, the `auto:` note or `applied_at`. Only the
selected column set changes.

### 2. BLOCKER 2 (production, minimal)

Cast the three CASE parameters in `_UPDATE_BY_LINK_SQL`:

```sql
updated_at = CASE
  WHEN (location IS NULL AND %s::text IS NOT NULL)
    OR (apply_email IS NULL AND %s::text IS NOT NULL)
    OR (link IS NULL AND %s::text IS NOT NULL)
  THEN now() ELSE updated_at END
```

Keep the parameter count and order exactly as they are; the call site in
`upsert_jobs` passes seven values and must not change. The `COALESCE(...)` and
`WHERE link = %s` placeholders stay as they are. The fill-empty-only behaviour
and the "bump `updated_at` only when a value is filled" rule must match
`_UPSERT_SQL`.

### 3. SHOULD FIX 1 (verification only)

No code change. After the two production fixes, run the targeted DB tests and
confirm the fix-8 test now reaches and passes its assertions. If it still fails
for a genuine test-side reason, make the smallest test correction that preserves
every assertion; record the reason in `NOTES.md`. Do not weaken the assertions.

### 4. SHOULD FIX 2 (release gate)

In `NOTES.md`, add a short **Release gate** rule to the fix-9 session note and to
the runbook area: any change to `worker/src/worker/db.py` must be verified with
the opt-in DB suite before commit:

```powershell
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q
```

State why: the default offline suite skips every DB case, so it cannot catch a
missing SELECT column or an untyped parameter; this review found both only under
`RUN_DB_TESTS=1`. The gate is "blocked on owner migration" while `0001` is
unapplied, and this session must not migrate.

## Scope — files that may be edited

- `worker/src/worker/db.py` — only the two fixes above.
- `NOTES.md` — fix-9 session note, Current status, release gate.
- `worker/tests/test_db.py` — **only if** the targeted run exposes a genuine
  test-side defect; the expected path is no change. Do not weaken assertions.

Verify only; do not edit:

- `worker/src/worker/**` other than `db.py` (including `status.py`,
  `pipeline.py`, `models.py`, `extractor.py`, `gmail_client.py`)
- every other `worker/tests/**` file, `worker/requirements*.txt`,
  `worker/Dockerfile`, `worker/pyproject.toml`
- `web/**`, `web/drizzle/**`, both Dockerfiles, both `.dockerignore` files,
  `docker-compose*.yml`, `.gitignore`, `scripts/**`, `secrets/**`, `.env`
- `SPEC.md`, `REVIEW.md`, `prompts/**`

## Hard rules

- **No behaviour change beyond the two fixes.** Matching order, forward-only
  transitions, ambiguity no-op, `auto:` note, `applied_at`, `updated_at`
  semantics and the link-conflict "never fail the email" rule stay as they are.
- **Never read, print, grep or list `.env` or `secrets/`.** Never run an auth
  helper. Do not print `DATABASE_URL`.
- **No live Gmail or Ollama call, no real batch.** Do not start the `worker` or
  `queue-worker` service normally.
- **No migration is applied in this session.** Do not run `db:migrate` or any
  DDL. If the local database lacks `0001` (`processed_emails.received_at`
  missing), stop and report the owner action; do not apply it yourself.
- **No commit.** Do not `git add`, `git commit` or amend. Do not edit
  `REVIEW.md`.

## Tests to run (worker image only; never host Python)

Rebuild the worker test image after the edits:

```powershell
docker build -t job-tracker-worker ./worker
```

Targeted opt-in DB tests (these do **not** touch `processed_emails.received_at`,
so they must pass even if `0001` is unapplied):

```powershell
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q -k "wafer_confirmation or status_transitions_are_forward_only or status_confirmation_with_no_match or forced_link_conflict_updates_existing_row"
```

Expected: all selected tests pass. `test_wafer_confirmation_...` proves the
normalized-company match (`Wafer Technologies` vs `Wafer Technologies Pvt Ltd`);
`test_status_transitions_...` proves forward-only, the rejection transition and
the ambiguity no-op; `test_status_confirmation_with_no_match_...` proves the
insert path; `test_forced_link_conflict_updates_existing_row` proves the
link-conflict fallback no longer raises `IndeterminateDatatype`.

Full opt-in DB suite:

```powershell
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q
```

- If `0001` is applied: expect all green.
- If `0001` is **not** applied: the only remaining failures must be
  `UndefinedColumn: column "received_at" of relation "processed_emails" does
  not exist`. Report the suite as **blocked on owner migration**, list the
  count, and do not migrate. Any other failure is a code defect and must be
  fixed or reported as a failure, not excused.
- Do not run `docker compose down`, do not run the worker service normally.

Offline suite and lint (must stay green; the DB cases skip):

```powershell
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Baseline: **369 passed, 19 skipped** offline; ruff clean. The production fixes
must not change the offline counts.

## Numbered steps

1. **Baseline (read-only).** Run `git status` and
   `git --no-pager log --oneline -10`; read `REVIEW.md`, the fix-8 `NOTES.md`
   section, `db.py` (`_UPDATE_BY_LINK_SQL`, `upsert_jobs`,
   `apply_email_status`) and the task-11/fix-8 DB tests.
2. **Reproduce.** Run the targeted DB command and confirm the current failures:
   `KeyError: 'company'` for the status tests and `IndeterminateDatatype` for
   the link-conflict test. If the DB itself is unreachable, stop and report;
   do not start services beyond the one-off `docker compose run`.
3. **Fix BLOCKER 1** by adding `company` to the normalized-company SELECT.
4. **Fix BLOCKER 2** by casting the three CASE parameters to `%s::text`.
5. **Verify.** Rebuild the test image, then run the targeted DB tests, the full
   DB suite, the offline suite, ruff check and ruff format.
6. **Docs.** Add the fix-9 session note, update Current status, and record the
   release gate per §NOTES. Report and end with `STOP`. Do not commit.

## Update NOTES.md, do not commit

Add a `## Session notes — fix 9 (task-11 review BLOCKERs)` section with:

- the two defects in two or three sentences each (missing `company` in the
  normalized-company SELECT → `KeyError`; bare `IS NOT NULL` parameters →
  `IndeterminateDatatype` in the link-conflict fallback);
- the two production fixes (added `company`; cast the three CASE parameters to
  `%s::text`), and confirmation that matching order, transitions, ambiguity
  no-op, `auto:` note, `applied_at`, `updated_at` semantics and the
  link-conflict "never fail the email" rule are unchanged;
- files edited (`worker/src/worker/db.py`, `NOTES.md`, and
  `worker/tests/test_db.py` only if a test-side correction was needed) and
  confirmation that `SPEC.md`, `REVIEW.md`, the drafts feature, web, compose,
  manifests and all other tests are unchanged;
- every command and exact result (targeted DB tests, full DB suite, offline
  pytest, ruff check/format), including the before-fix failures and any
  migration-blocked limitation;
- the **release gate**: any `worker/src/worker/db.py` change must be verified
  with `RUN_DB_TESTS=1 ... pytest -m db` because the offline suite skips DB
  cases; note that the gate is blocked on the owner applying `0001`;
- confirmation that no `.env`/`secrets/` value was read or printed, no live
  Gmail/Ollama call ran, no migration was applied, no row outside the test
  prefix was written or deleted, and nothing was committed.

Update "Current status": fix 9 fixes the two BLOCKERs and the two SHOULD FIX
items; task 11's SHOULD FIX is resolved pending owner re-review; the DB suite is
migration-blocked until the owner runs `docker compose up -d --build`; task 10
remains unchecked and owner-gated. Do not edit `REVIEW.md`.

## Report format

Reply with exactly this shape, short and factual:

```text
Fix 9 complete (task-11 review BLOCKERs + SHOULD FIX).

BLOCKER 1:
- <one line: cause and fix>

BLOCKER 2:
- <one line: cause and fix>

SHOULD FIX:
- 1: <verified / not verified + reason>
- 2: <release gate documented>

Files:
- edited: worker/src/worker/db.py, NOTES.md
- test edits: <none or worker/tests/test_db.py + reason>
- production behaviour: unchanged except the two fixes

Verification:
- targeted DB tests: <N passed / N failed + reason>
- full DB suite: <N passed, N failed / blocked + reason>
- worker pytest: <N passed, N skipped>
- ruff check: <pass/fail>
- ruff format --check: <pass/fail>

Migration: not applied by this session.
NOTES.md: updated, not committed.
REVIEW.md: unchanged; the task-11 SHOULD FIX awaits owner re-review.
Live Gmail/Ollama: not run.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Never
include `.env` values, tokens, email bodies, subjects, addresses or long logs.

STOP
