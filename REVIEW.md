# Review — task 11 (source email, received date, automatic status)

Scope: uncommitted task-11 working tree vs `69ec0b6`. Read-only review: no
docker/python/node/npm/pip was run; the `NOTES.md` results (369/19, ruff, 128,
typecheck/lint/build, migration generation) are **unverified**. Only this file
was written.

## BLOCKER

None.

## SHOULD FIX

1. `worker/tests/test_db.py:497` — `test_status_transitions_are_forward_only_and_ambiguity_is_ignored`
   - Wrong: the `interview` seed (line 502) and the `applied` seed (line 515) both
     keep the default `title="Data Analyst"` / `company="Wafer Technologies Pvt Ltd"`.
     For the `applied -> rejected` call (line 522), `apply_email_status` step 3 finds
     two normalized company/title candidates and returns `[]` (ambiguous), so
     `assert len(results) == 1` fails when `RUN_DB_TESTS=1`.
   - Fix (text): give the interview seed a distinct title/company, or delete it
     before the rejection case, so exactly one candidate matches `applied_id`.

## NOTE

1. `worker/src/worker/status.py:78` — `normalize_title` is exported and tested but
   never used by the worker; `db.py:306` matches with `lower(title)`. Titles differing
   only by punctuation ("Data Analyst!" vs "Data Analyst") still miss. Use the helper
   in the candidate filter or drop it and reconcile the task/SPEC wording.
2. `worker/src/worker/db.py:307` — `apply_email_status` step 3 caps candidates at
   `LIMIT 50`; a real match beyond 50 same-title rows is treated as no match and a
   duplicate job is inserted. Narrow by company before the limit or document the bound.
3. `worker/src/worker/db.py:349` — the new-row insert handles only
   `jobs_link_unique`; a concurrent `jobs_dedupe_key_unique` violation re-raises. Under
   the pipeline's "DB failures abort the run" policy that ends the batch; treat it like
   the link conflict or document it.
4. `worker/src/worker/db.py:279` — `apply_email_status` applies the signal to every
   extracted job, while SPEC §5.2 says "the single matching job". A status email that
   extracts several roles can advance each. Confirm this is intended or stop after the
   first match.
5. `worker/tests/test_db.py:544` — the second half of
   `test_upsert_touches_updated_at_only_when_it_fills_a_value` compares `updated_at`
   with `old` (2020) but the seeded row already has `now()`, so it passes even if the
   CASE never bumps. Set that row's `updated_at = old` before the upsert.
6. `worker/tests/test_db.py:473` — the "no duplicate" count is not scoped to the test
   prefix (`lower(title) = 'Data Analyst'`); a leftover row makes it flaky. Add
   `email_id LIKE prefix || '%'`.
7. `worker/tests/fakes.py:66` — `FakeGmailClient` calls `skip_many` once with all ids,
   not once per page like the real client; the per-page contract is tested only at the
   Gmail-client level. Document the difference or make the fake paginate.
8. `worker/tests/test_pipeline.py:289` — the status tests assert `status_calls` but not
   that a status email's `received_at` reaches `mark_processed`; the received-date test
   uses the upsert path. Add one status-path assertion.
9. `web/src/server/jobs/{queries,detail,mutations}.ts` — the new left join and the
   mutation received-date lookup have no DB-backed test; only pure mapping is covered.
10. `web/src/components/jobs/{JobsTable,JobDetailView}.tsx` — the new columns/rows have
    no component test.
11. `worker/src/worker/db.py:321` — a matched existing row only changes status; it never
    fills a missing `link`/`location`/`apply_email`. This follows task D3, but a
    confirmation mail carrying the posting URL will not improve the row; document it.

## Scope / privacy / secrets

- The implementation changed only files in the task-11 allowlist; `prompts/**`, `.env`,
  `secrets/`, compose files, Dockerfiles and manifests are untouched. This review wrote
  only `REVIEW.md`.
- New code adds no body, subject, sender, address or URL to logs or errors; the only new
  persisted values are `received_at` and the `auto: <type> <id>` note (the job row shape
  is unchanged).
- `gmail.readonly`, retries, lookback, dedupe keys, filter, URL policy and resolver
  are unchanged.

Verdict: **FIX FIRST** (one opt-in DB test; the default worker/web suite is unaffected).
STOP
