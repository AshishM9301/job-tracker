# Fix 8 — task-11 review SHOULD FIX (ambiguous status-transition DB test)

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `REVIEW.md` (task-11 review),
`worker/tests/test_db.py` (the task-11 section and the `_confirmation` / `_seed_job`
helpers), `worker/src/worker/db.py` (`apply_email_status`), `worker/src/worker/status.py`,
and the task-11 section of `NOTES.md` before editing anything.

## Baseline

- `git status` is clean. HEAD is `513007c` ("feat: add processed_emails table and related
  functionality"); task 11 is committed. Tasks 1–9, fixes 4–7 and task 11 are committed.
- `REVIEW.md` (task 11) verdict is **FIX FIRST**: **no BLOCKER**, **one open SHOULD FIX**,
  plus 11 NOTEs. The NOTEs are **out of scope**; do not implement them. Do not edit
  `REVIEW.md`.
- **The next implementation work is blocked until this SHOULD FIX is fixed and the owner
  re-reviews.** This session fixes only that one finding.
- Task 10 is the only unchecked `NOTES.md` box, but it is already implemented and
  committed (`d1c5259`); its checkbox is open only for the owner's live draft
  verification. **Do not redo task 10 and do not touch the drafts feature.**

## The finding (SHOULD FIX 1)

`worker/tests/test_db.py` — `test_status_transitions_are_forward_only_and_ambiguity_is_ignored`
(around line 497).

The `interview` seed (around line 502) and the `applied` seed (around line 515) both use
`_seed_job`'s default `title="Data Analyst"` / `company="Wafer Technologies Pvt Ltd"`.
The later `applied -> rejected` call uses `_confirmation(signal="rejected", ...)`, whose
company is `"Wafer Technologies"`. Step 2 (exact company/title) misses because of the
legal suffix; step 3 (same lowercased title, normalized company) then finds **both** the
interview row and the applied row, treats the match as ambiguous, returns `[]`, and
`assert len(results) == 1` fails when `RUN_DB_TESTS=1`.

The same collision also muddies the final "two exact matches are ambiguous" scenario:
the earlier interview/applied rows share the default title and can join the candidate
set.

## Required fix (test-only)

Rewrite **only** `test_status_transitions_are_forward_only_and_ambiguity_is_ignored` so
each scenario has its own title and cannot collide with the others:

1. **interview -> applied no-op.** Seed the interview row with
   `title="Interview Role"` and call
   `_confirmation(signal="applied", title="Interview Role")`. The seeded company stays
   `"Wafer Technologies Pvt Ltd"` and the confirmation company stays
   `"Wafer Technologies"`, so this still exercises the normalized-company match. Assert
   the result is `[]` and the row stays `interview`.
2. **applied -> rejected.** Seed the applied row with `title="Applied Role"` and call
   `_confirmation(signal="rejected", email_type="rejection", title="Applied Role")`.
   Assert exactly one result, `job_id == applied_id`, and the row becomes `rejected`.
3. **Ambiguous exact match.** Seed two rows with `title="Ambiguous Role"` and
   `company="Wafer Technologies"` (the exact confirmation company), then call
   `_confirmation(signal="applied", title="Ambiguous Role")`. Step 2 now sees exactly two
   exact company/title matches, returns `[]`, and both rows stay `new`.

Keep the existing helper signatures; `_confirmation` already accepts `title` and
`_seed_job` already accepts `title`/`company`. Do **not** change production code, the
matching logic, the transition rules, `status.py`, or `db.py`. Do not weaken the
assertions: the point is still no-op, forward-only, unambiguous matching, and ambiguity
doing nothing.

## Scope — files that may be edited

- `worker/tests/test_db.py` — only the one test above.
- `NOTES.md` — the fix-8 session note and "Current status".

Verify only; do not edit:

- `worker/src/worker/**` (including `db.py`, `status.py`, `pipeline.py`), every other
  `worker/tests/**` file, `worker/requirements*.txt`, `worker/Dockerfile`,
  `worker/pyproject.toml`
- `web/**`, `web/drizzle/**`, both Dockerfiles, both `.dockerignore` files,
  `docker-compose*.yml`, `.gitignore`, `scripts/**`, `secrets/**`, `.env`
- `SPEC.md`, `REVIEW.md`, `prompts/**`

## Hard rules

- **No production behaviour change.** This is a test-only correction; the matching order,
  forward-only transitions, `auto:` note and `applied_at` rules stay exactly as they are.
- **Never read, print, grep or list `.env` or `secrets/`.** Never run an auth helper.
- **No live Gmail or Ollama call, no real batch.** Do not start the `worker` or
  `queue-worker` service normally.
- **No migration is applied in this session.** Do not run `db:migrate` or any DDL. If the
  local database does not have `0001` applied (`processed_emails.received_at` missing),
  stop and report that the owner must run `docker compose up -d --build`; do not apply it
  yourself.
- **No commit.** Do not `git add`, `git commit` or amend. Do not edit `REVIEW.md`.

## Tests to run (worker image only; never host Python)

Offline suite (DB cases skipped, so this must stay green and unchanged):

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Baseline: **369 passed, 19 skipped** (task-11 notes). The fix changes one skipped test, so
the offline counts must not change.

Opt-in DB proof. `db` must already be running with `0001` applied; the test writes and
deletes only its own `task4-<uuid>-` prefix. Run the targeted test first, then the full DB
suite:

```powershell
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q -k status_transitions_are_forward_only_and_ambiguity_is_ignored
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q
```

This one-off run executes pytest, not the worker entrypoint. The service's `secrets/`
mount is present but the tests never read it; no Gmail client is constructed. Do not run
`docker compose down`, do not run the worker service normally, and do not print the
`DATABASE_URL`.

Expected: the targeted test passes (it failed with `assert len(results) == 1` before the
fix); the full DB suite passes. If the full suite fails only because
`processed_emails.received_at` does not exist, record that the migration is not applied
and report the DB suite as **blocked on owner action** — do not migrate.

## Numbered steps

1. **Baseline (read-only).** Run `git status` and
   `git --no-pager log --oneline -10`; read `REVIEW.md`, the task-11 test/helpers,
   `db.py::apply_email_status` and the task-11 `NOTES.md` section.
2. **Reproduce.** With `RUN_DB_TESTS=1`, run the targeted test and confirm the current
   ambiguity failure. If the DB lacks `0001`, stop and report the owner action instead.
3. **Fix the test** per "Required fix" (distinct titles, exact-company ambiguity case).
   Change nothing in production code.
4. **Verify.** Targeted DB test, full DB suite, offline pytest, ruff check, ruff format.
5. **Docs.** Update `NOTES.md` per §NOTES, then report and end with `STOP`. Do not commit.

## Update NOTES.md, do not commit

Add a `## Session notes — fix 8 (task-11 review SHOULD FIX)` section with:

- the finding in two or three sentences (shared default title/company made the rejection
  call ambiguous, so `assert len(results) == 1` failed with `RUN_DB_TESTS=1`);
- the fix: each scenario now has its own title, and the ambiguity case uses the exact
  company so step 2 sees exactly two matches;
- files edited (`worker/tests/test_db.py`, `NOTES.md`) and confirmation that production
  code, matching logic, transitions, SPEC, `REVIEW.md` and the drafts feature are
  unchanged;
- every command and exact result (targeted DB test, full DB suite, offline pytest, ruff
  check/format), including the before-fix failure and any DB-suite limitation;
- confirmation that no `.env`/`secrets/` value was read or printed, no live Gmail/Ollama
  call ran, no migration was applied, no row outside the test prefix was written or
  deleted, and nothing was committed;
- the owner action: re-review the fix and, if the DB suite was blocked, run
  `docker compose up -d --build` so `0001` is applied.

Update "Current status": task 11's SHOULD FIX is fixed and awaiting owner re-review; task
10 remains unchecked and owner-gated. Do not edit `REVIEW.md`.

## Report format

Reply with exactly this shape, short and factual:

```text
Fix 8 complete (task-11 review SHOULD FIX).

Finding:
- <one line>

Fix:
- <one line>

Files:
- edited: worker/tests/test_db.py, NOTES.md
- production code: unchanged

Verification:
- targeted DB test: <pass/fail/skipped + reason>
- full DB suite: <N passed, N skipped / blocked + reason>
- worker pytest: <N passed, N skipped>
- ruff check: <pass/fail>
- ruff format --check: <pass/fail>

Migration: not applied by this session.
NOTES.md: updated, not committed.
REVIEW.md: unchanged; the SHOULD FIX stays open until the owner re-reviews.
Live Gmail/Ollama: not run.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Never include
`.env` values, tokens, email bodies, subjects, addresses or long logs.

STOP
