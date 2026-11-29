# Task 5 Review

Scope: uncommitted task-5 changes since b6640f0. Read-only; tests, typecheck,
lint and build were not run, so NOTES.md's verification table is unverified.

## BLOCKER

1. **Stale `nextCursor` can skip rows.** `web/src/components/jobs/JobsView.tsx`
   takes `nextCursor` from `listQuery.data` (66) while `keepPreviousData` (61)
   still returns the previous query's page after a filter/sort/limit change.
   `handleNext` (134-138) sends the new filters with the old cursor;
   `decodeCursor` validates the cursor's schema and sort/dir (cursor.ts
   136-151) but cannot know the filters changed, so the server applies the new
   WHERE after an old-result boundary and silently skips rows (task-5 §5.3).
   Fix: expose `nextCursor` only when `!listQuery.isPlaceholderData`, and
   disable Next/Previous while fetching.

## SHOULD FIX

2. **Cursor values are shape-validated only.** `web/src/server/jobs/cursor.ts`
   `timestampValue`/`dateValue` (26-27) accept impossible values such as
   `2026-13-40T25:61:61.000000Z` or `2026-02-31`; `valueExpression` (76-88)
   casts them in Postgres, yielding 500 instead of BAD_REQUEST. The
   `company`/`title` values (30-36) are not lowercased, so an edited cursor can
   compare mixed case against `lower(column)` and return wrong pages. Fix:
   validate real calendar/timestamp values (or map cast errors to
   BAD_REQUEST) and normalize/reject non-lowercase company/title values.

3. **Pagination predicates are not behavior-tested.** `cursor.test.ts` 105-114
   only asserts `keysetPredicate(...)` is defined; the SQL, the `posted_date`
   NULL tail and the id tiebreaker are untested. NOTES.md (298, 302-303) says
   the temporary smoke script checked pagination, but the script is deleted and
   the claim is unverified. Fix: re-run a documented smoke check or add a test
   that asserts each predicate branch.

## NOTE

4. **Filter helpers have no direct tests.** `filters.ts` `parseDateOnly` (14-30)
   and `buildJobsWhere` (41-102) carry the impossible-date, literal `%`/`_`,
   company-case and inclusive-range rules; no committed test exercises them.
   Fix: add `filters.test.ts` if the task allowlist permits, otherwise record
   the gap.

5. **Long search/company input is silently lost.** `FilterBar.tsx` (87-94,
   100-113) has no `maxLength`; a >200-char value is serialized, then dropped by
   `parseJobListSearchParams` (job-list-params.ts 62, 78), wiping the input and
   leaving the list unfiltered. Fix: `maxLength={200}` or truncate first.

6. **The limit select cannot represent every accepted limit.** `Pagination.tsx`
   (38-47) offers 25/50/100, while `job-list-params.ts` (93-97) accepts any
   1-100; a shared `limit=30` URL has no matching option. Fix: restrict the
   parser or include the current value.

7. **"Back to first page" clears all filters.** `JobsView.tsx` (227-230) calls
   `handleClearAll` (118-121), so recovering from a bad cursor loses filters.
   Fix: delete only `cursor` and reset the cursor stack.

8. **Browser back/forward desyncs the cursor stack.** `JobsView.tsx` (46,
   140-145) keeps it in state only; after back/forward, Previous can navigate to
   the wrong page. Fix: reset the stack when `input.cursor` changes externally.

9. **Pre-existing at HEAD, not this diff:** `worker/src/worker/db.py` never
   commits; `JobStore.close()` (98-101) rolls back. The dashboard shows only
   manually seeded rows until the task-4 blocker is fixed.

## Verified

- Scope: only allowed task-5 files changed; no contracts, schema, migration,
  worker, compose or Dockerfile edits; temporary smoke scripts removed.
- Privacy: queries/UI/CSV expose job fields only (no apply_email, sender,
  subject or body); server logs error names only; no cloud calls.
- Secrets: `.env`/`secrets/` untouched; ignores unchanged; Gmail scope unchanged.
- SQL: all user values bound; sort/dir fixed maps; CSV RFC 4180; 5,000 guard
  correct by inspection. Unverified: NOTES.md test/smoke/manual results.

FIX FIRST
