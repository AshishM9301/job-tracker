# Review — fix 8/9 (task-11 review blockers)

Scope: uncommitted tree since `513007c` — `worker/src/worker/db.py`,
`worker/tests/test_db.py`, `NOTES.md`, `REVIEW.md`; untracked
`prompts/fix-8.md` and `prompts/fix-9.md` are task inputs. Read-only: no
docker/python/node/npm/pip was run, so all test results below are as reported in
`NOTES.md` and **unverified** here.

## BLOCKER

None. Both fix-8 blockers are correctly repaired:
- `worker/src/worker/db.py:306` now selects `company`, so the normalized-company
  comprehension no longer raises `KeyError`.
- `worker/src/worker/db.py:58-60` now casts the three CASE parameters to
  `%s::text`, so the link-conflict UPDATE no longer raises `IndeterminateDatatype`.

## SHOULD FIX

None found in the fix-8/9 diff.

## NOTE

1. Release gate (`NOTES.md:109`) — the project requires the full opt-in DB suite
   before committing any `db.py` change; it is still **unverified/blocked**:
   `0001` is not applied, so the full suite reports 11 `UndefinedColumn`
   (`received_at`) failures. The targeted 4-test run is reported green but was not
   run here. Owner: apply `0001` with `docker compose up -d --build`, then run
   `docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q`
   before committing `db.py`.
2. `worker/tests/test_db.py:535` — the ambiguous case now uses the exact company
   for both rows, so "several exact matches" is covered but "several normalized
   matches" is not. The interview/applied cases cover normalized matching but not
   its ambiguity. Add a same-title pair whose companies differ only by a legal
   suffix, or document the gap.
3. `worker/src/worker/db.py:58-60` — the `link IS NULL AND %s::text IS NOT NULL`
   branch is unreachable because `WHERE link = %s` guarantees a non-null link.
   Harmless dead condition; consider removing it.
4. `worker/tests/test_db.py:221` — `test_forced_link_conflict_updates_existing_row`
   exercises the fixed UPDATE (seed has NULL location/apply_email) but never
   asserts `updated_at` changed, so the bump the CASE exists for is untested.
5. `worker/src/worker/db.py:349` (pre-existing, out of scope) — a concurrent
   `jobs_dedupe_key_unique` violation is re-raised and aborts the batch; only link
   conflicts are absorbed.
6. `worker/src/worker/db.py:285` (pre-existing, out of scope) — the signal is
   applied per extracted job, while SPEC §5.2 says "the single matching job"; a
   multi-role status email can advance several rows.
7. `worker/src/worker/db.py:307` (pre-existing) — `LIMIT 50` has no `ORDER BY`;
   a match beyond the first 50 same-title rows is treated as no match.
8. `worker/src/worker/status.py:78` (pre-existing) — `normalize_title` is tested
   but unused by matching; `db.py` compares `lower(title)`.
9. Scope/privacy/secrets — only `db.py`, `test_db.py`, `NOTES.md` and `REVIEW.md`
   changed; the two `prompts/` files are task inputs. No email body, subject,
   address or URL was added; `.env`, `secrets/`, compose files, Dockerfiles and
   `gmail.readonly` are untouched. No scope violation.
10. `NOTES.md` reports 4 targeted DB passes, 369/19 offline and ruff/format green;
    all are **unverified** here.

Verdict: **SAFE TO COMMIT** — the two production defects and the fix-8 test are
correct; the only open item is the owner-gated full DB release gate (NOTE 1).
STOP
