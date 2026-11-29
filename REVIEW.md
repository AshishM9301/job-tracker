# Review — uncommitted fixes since fa95571

Scope: the task-6 board + task-5 pagination fixes. Read-only; no docker/node/
npm/pip commands were run, so NOTES.md's typecheck/lint/build/73-test/manual
results are unverified. By inspection the diff adds 23 cases (9 board, 4
pagination, 10 cursor), matching the 50 + 23 claim.

## BLOCKER
None. The five prior findings are addressed for the cases named in the fix
prompt; the cursor-validation class has one residual edge (SHOULD FIX 1).
- Optimistic move: `planOptimisticMove` (`web/src/lib/board.ts` 41-56) returns
  null without source/target data; `BoardView.onMutate` (51-65) writes only when
  the plan exists; the target-undefined case is tested.
- Drop guard: `canDropOnColumn` (`board.ts` 59-65) is used by
  `BoardColumn.handleDrop` (54-61); null/same/disabled cases are tested.
- Stale cursor: `derivePaginationState` (`web/src/lib/pagination.ts` 18-26) and
  `JobsView` (62-68, 141-154) hide the cursor and disable navigation while
  placeholder/fetching; four helper tests.
- Cursor validation: `cursor.ts` 28-70 adds a UTC calendar check,
  `parseDateOnly` for posted_date, and lowercase company/title; tests cover
  impossible values and a leap day.
- Predicate tests: `cursor.test.ts` 165-230 asserts SQL branches, id
  tiebreakers, the posted_date NULL tail, and bound params via `PgDialect`.

## SHOULD FIX
1. **Year-zero cursors still reach Postgres.** `web/src/server/jobs/cursor.ts`
   `isValidTimestamp` (32-54) and `dateValue` (57-60) accept `0000-...` because
   JS `Date` supports year 0. Postgres has no year zero and rejects direct
   date/timestamptz input, so a crafted cursor passes `decodeCursor` and fails
   at `$1::date`/`$1::timestamptz` (a 500, not BAD_REQUEST). Fix: return false
   when `year < 1` in `isValidTimestamp`, and after `.nullable()` add a refine
   accepting null or `Number(value.slice(0, 4)) >= 1` for the posted_date value;
   add `0000-...` cases to `cursor.test.ts`.

## NOTE
2. **Lowercase guard assumes JS and Postgres agree.** `cursor.ts` line 61
   checks `value === value.toLowerCase()`, while `cursorExpression` (86-89)
   generates company/title values with Postgres `lower()`. Locale-specific
   Unicode can differ, so a server-generated cursor could be rejected by
   `encodeCursor`. Unverified for this DB; if confirmed, validate against the
   SQL-generated value or drop the JS-only check.
3. **Pre-fetch double-clicks can corrupt the cursor stack.** `JobsView`
   `handleNext`/`handlePrevious` (141-154) rely on `isFetching` to block; before
   the route/query starts, a rapid double-click can push/pop `cursorStack`
   twice (e.g. double Previous loses the page-1 entry). Add a local navigation
   lock or disable the buttons immediately on click.
4. **Order-by and posted_date asc are not behavior-tested.**
   `cursor.test.ts` 165-230 tests predicates but not `orderByFor`
   (`cursor.ts` 125-130); the posted_date NULL-tail predicate is only correct
   with `NULLS LAST` and the same id direction, and a regression there would
   pass. Add order-by assertions and a posted_date asc case, or a DB-backed
   page test.
5. **Known task-6 NOTEs remain optional:** `detail.ts` 12-20 reads job/history
   in separate queries; `NotesEditor.tsx` 50-53/95-101 can queue a duplicate
   blur save; no committed test covers `updateStatus` transaction semantics or
   `getJobById`. Task-5 NOTE #8 (cursorStack vs browser history) also remains.
   The fix prompt explicitly left these untouched.

## Verified
- Scope: the fix session's diff contains only the allowed fix files plus
  `NOTES.md`; `REVIEW.md` is this review. No schema, migration, contract,
  package, worker, compose or task-7 change.
- Privacy/secrets: the diff contains no `.env`/`secrets/` content, email
  bodies, subjects, addresses or new logging; no cloud call. `.gitignore` and
  `.dockerignore` still exclude credentials; the Gmail scope is still
  `gmail.readonly` (unchanged).
- SQL: new predicate values are bound; tests assert `$n` params; no raw input
  reaches SQL; no new unbounded loop (cursor <= 500, target <= 100).
- Board/pagination: optimistic snapshot/rollback, target guard, drop guard,
  stale-cursor guard, debounced/serialized notes and the server-ordered
  timeline remain intact.
- Idempotency/failure isolation: untouched by this diff; no worker or schema
  change.
- Tests: new cases call the real helpers/dialect, not mocks; execution is
  unverified.

FIX FIRST
