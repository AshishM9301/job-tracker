# Fix prompt — review findings (task 6 board + task 5 pagination)

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read `prompts/review-status.md` and `REVIEW.md` first. Fix **only**
the five open BLOCKER/SHOULD FIX findings listed there. Do not start task 7. Do
not fix any NOTE item.

---

## 1. Scope — files you may edit

Allowed:

- `web/src/lib/board.ts`
- `web/src/lib/board.test.ts`
- `web/src/components/board/BoardView.tsx`
- `web/src/components/board/BoardColumn.tsx`
- `web/src/lib/pagination.ts` (new)
- `web/src/lib/pagination.test.ts` (new)
- `web/src/components/jobs/JobsView.tsx`
- `web/src/server/jobs/cursor.ts`
- `web/src/server/jobs/cursor.test.ts`
- `NOTES.md`

Do **not** edit anything else. In particular: no `schema.ts`, `drizzle/`,
contracts, tRPC router, mutations, detail, notes editor, `JobCard`,
`Pagination.tsx`, `filters.ts`, `queries.ts`, worker, compose, Dockerfile,
`package.json`, `package-lock.json`, `.env` or `secrets/`. No schema,
migration or contract change. No new dependencies. No commits.

If a fix appears to need a file outside this list, stop and report instead of
editing it.

---

## 2. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- Container-only. Do not run host `npm`, `npx`, `node`, `tsc`, `vitest`, `psql`
  or Python.
- This is a web fix. Use the existing `job-tracker-web-builder` image for all
  checks. The Python `worker` container has no Node toolchain; do not start it.
- Never print, `Get-Content`, `cat` or echo `.env`. Never read or write
  `secrets/`. Never run `docker compose config` or `docker compose exec db env`.
  If a command prints a connection string or password, do not paste it into
  `NOTES.md` or the report.
- Keep the compose web binding `127.0.0.1:${WEB_PORT:-3000}:3000`. If port 3000
  is held by another project, set `$env:WEB_PORT=3001` for this session; never
  stop the other project. Do not run `docker compose down -v`.

---

## 3. Area A — board optimistic move + drop guard

### A1. Fix finding 1: never remove a card unless the target cache exists

In `web/src/lib/board.ts`, add a pure helper:

```ts
export interface OptimisticMovePlan {
  source: JobSummary[];
  target: JobSummary[];
  stats: Record<JobStatus, number> | null;
}

export function planOptimisticMove(
  source: { status: JobStatus; items: readonly JobSummary[] } | undefined,
  target: { status: JobStatus; items: readonly JobSummary[] } | undefined,
  stats: Record<JobStatus, number> | undefined,
  id: string,
  to: JobStatus,
): OptimisticMovePlan | null {
  if (!source || !target) return null;
  const moved = source.items.find((item) => item.id === id);
  if (!moved || moved.status === to) return null;
  return {
    source: removeJob(source.items, id),
    target: insertJobSorted(target.items, { ...moved, status: to }).slice(0, 100),
    stats: stats ? moveStats(stats, source.status, to) : null,
  };
}
```

Use it in `BoardView.tsx` `onMutate`. Resolve the source and target snapshots
first, then compute the plan. Only call `utils.jobs.list.setData` for the source
and target when `plan` is non-null; call `utils.jobs.stats.setData` only when
`plan.stats` is non-null. The shape should be:

```ts
const source = lists.find((entry) => entry.data?.items.some((item) => item.id === id));
const target = lists.find((entry) => entry.status === status);
const from = source?.status;
const plan = planOptimisticMove(
  source?.data ? { status: source.status, items: source.data.items } : undefined,
  target?.data ? { status: target.status, items: target.data.items } : undefined,
  stats?.byStatus,
  id,
  status,
);

if (from && from !== status && source?.data && target?.data && plan) {
  utils.jobs.list.setData(boardListInput(from), { ...source.data, items: plan.source });
  utils.jobs.list.setData(boardListInput(status), { ...target.data, items: plan.target });
  if (stats && plan.stats) {
    utils.jobs.stats.setData(undefined, { ...stats, byStatus: plan.stats });
  }
}
return { lists, stats };
```

Do not remove from the source, insert into the target, or change stats when the
target cache is undefined, the job is missing, or the move is same-status. A
missing stats cache must not block the list move; it only skips the count
update. `onError`/`onSettled` stay as they are.

### A2. Fix finding 2: use the same guard for highlight and drop

In `web/src/lib/board.ts`, add:

```ts
export function canDropOnColumn(
  dragSource: JobStatus | null,
  target: JobStatus,
  disabled: boolean,
): boolean {
  return dragSource !== null && dragSource !== target && !disabled;
}
```

In `BoardColumn.tsx`, derive `dropAllowed` with this helper and use it in
`handleDrop`:

```ts
const dropAllowed = canDropOnColumn(dragSource, status, disabled);
// ...
const handleDrop = (event: DragEvent<HTMLElement>) => {
  event.preventDefault();
  setEnterDepth(0);
  const id = event.dataTransfer.getData("text/plain");
  if (!dropAllowed || !id) return;
  onMove(id, status);
  onDragEnd();
};
```

This must ignore a null `dragSource` (selected text, external link), the same
status, and a disabled column. Do not call `onMove` in those cases. Keep the
existing highlight behaviour otherwise.

### A3. Tests for area A

Add to `web/src/lib/board.test.ts`:

- `planOptimisticMove` returns `null` when the target column data is undefined.
- It returns `null` when the source data is undefined or the job id is absent.
- It returns `null` for a same-status move.
- A real move removes the id from the source, inserts it into the target in
  `createdAt DESC, id DESC` order with the new status, updates the stats counts,
  caps the target at 100, and does not mutate either input array.
- With `stats` undefined it still returns the source/target plan with
  `stats: null`, so a failed stats query does not block a list move.
- `canDropOnColumn` is false for `null` source, same status, and `disabled`;
  true only for a different status when enabled.

No React component tests and no new test dependency.

---

## 4. Area B — table pagination and cursor validation

### B1. Fix finding 3: hide the stale cursor and disable navigation while fetching

Create `web/src/lib/pagination.ts`:

```ts
export interface PaginationStateInput {
  nextCursor: string | null | undefined;
  isPlaceholderData: boolean;
  isFetching: boolean;
  previousCount: number;
}

export interface PaginationState {
  nextCursor: string | null;
  hasNext: boolean;
  hasPrevious: boolean;
}

export function derivePaginationState(input: PaginationStateInput): PaginationState {
  const blocked = input.isPlaceholderData || input.isFetching;
  const nextCursor = blocked ? null : (input.nextCursor ?? null);
  return {
    nextCursor,
    hasNext: nextCursor !== null,
    hasPrevious: !blocked && input.previousCount > 0,
  };
}
```

Use it in `JobsView.tsx` immediately after `listQuery`:

```ts
const pagination = derivePaginationState({
  nextCursor: listQuery.data?.nextCursor,
  isPlaceholderData: listQuery.isPlaceholderData,
  isFetching: listQuery.isFetching,
  previousCount: cursorStack.length,
});
const nextCursor = pagination.nextCursor;
```

Then:

- `handleNext` returns early unless `pagination.hasNext` and `nextCursor` are
  present, and also checks `listQuery.isFetching`/`isPlaceholderData`.
- `handlePrevious` returns early unless `pagination.hasPrevious`, and also
  checks the fetching flags.
- Pass `hasNext={pagination.hasNext}` and
  `hasPrevious={pagination.hasPrevious}` to the existing `Pagination`
  component. Do not edit `Pagination.tsx`.
- Keep the existing `"Updating…"` message and the rest of the table view.

This prevents a placeholder page's old `nextCursor` from being sent with new
filters, and disables both navigation buttons while data is stale/fetching.

Add `web/src/lib/pagination.test.ts` with these exact cases:

- Stable data `{ nextCursor: "cursor-1", isPlaceholderData: false,
  isFetching: false, previousCount: 2 }` returns
  `{ nextCursor: "cursor-1", hasNext: true, hasPrevious: true }`.
- `isPlaceholderData: true` returns
  `{ nextCursor: null, hasNext: false, hasPrevious: false }`.
- `isFetching: true` returns
  `{ nextCursor: null, hasNext: false, hasPrevious: false }`.
- `{ nextCursor: null, previousCount: 0 }` returns
  `{ nextCursor: null, hasNext: false, hasPrevious: false }`.

### B2. Fix finding 4: validate real cursor values

In `web/src/server/jobs/cursor.ts`:

- Import `parseDateOnly` from `./filters` (pure helper; no cycle).
- Replace the regex-only timestamp schema with a regex plus a real calendar
  check. A suitable helper:

```ts
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/;

function isValidTimestamp(value: string): boolean {
  const match = TIMESTAMP_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}
```

- Apply `.refine(isValidTimestamp, "Invalid timestamp")` to the timestamp
  schema.
- Apply `.refine((value) => parseDateOnly(value) !== null, "Invalid date")`
  before `.nullable()` on the `posted_date` value schema.
- Reject non-lowercase `company`/`title` values with
  `.refine((value) => value === value.toLowerCase(), "Cursor value must be lowercase")`.
  A cursor generated by the server is already lowercase because the SQL uses
  `lower(...)`.
- Keep the existing base64, JSON, UUID, length, sort/dir and status checks.
  Keep the SQL casts; validation now runs before SQL.

This must make `2026-13-40T25:61:61.000000Z`, `2026-02-31T10:00:00.000000Z`,
`2026-02-31`, `"Acme"` and `"Backend Engineer"` cursors return `BAD_REQUEST`
rather than reaching Postgres or returning a wrong page.

Add `cursor.test.ts` cases for:

- `2026-13-40T25:61:61.000000Z` and `2026-02-31T10:00:00.000000Z` →
  `BAD_REQUEST`;
- `2026-02-31` → `BAD_REQUEST`;
- `"Acme"` company and `"Backend Engineer"` title → `BAD_REQUEST`;
- `2024-02-29T23:59:59.123456Z` and `2024-02-29` round-trip successfully.

### B3. Fix finding 5: behaviour-test every predicate branch

Extend `web/src/server/jobs/cursor.test.ts` using `PgDialect` from
`drizzle-orm/pg-core` (already available through `drizzle-orm`; no new
dependency):

```ts
const dialect = new PgDialect();
const predicate = keysetPredicate(sort, dir, payload);
const query = dialect.sqlToQuery(predicate!);
```

Assert substrings and bound params, not a full SQL snapshot. Cover:

- `created_at` desc and asc: the value comparison, the id tiebreaker with the
  same direction, and params `[value, UUID]`.
- `posted_date` desc with `value: null`: only the `IS NULL` tail plus the id
  tiebreaker; params `[UUID]`; no `::date`.
- `posted_date` desc with a real date: the date comparison, the equality
  branch, the `IS NULL` tail, the id tiebreaker, and params
  `[date, date, UUID]`.
- `company` and `title`: `lower("jobs"."<column>")` comparisons, id
  tiebreaker, and params.
- `status`: the status comparison/cast, id tiebreaker, and params.
- At least one `asc` and one `desc` id tiebreaker.

Add invalid-cursor cases for impossible timestamps, impossible dates, and
mixed-case company/title values. Add a valid leap-day case
(`2024-02-29T23:59:59.123456Z` and `2024-02-29`) so the new validation is not
over-strict.

If the exact Drizzle SQL text differs, run the test, read the local failure,
and adjust only the assertion strings to the real dialect output. Do not weaken
the branch coverage or remove the params/tiebreaker assertions.

---

## 5. Verification commands

Build the check image, then run every check in it:

```powershell
docker build --target builder -t job-tracker-web-builder ./web
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run build
```

All must pass. The existing 50 tests must still pass. Do not skip lint or
build.

If a browser is available, rebuild the runtime image and start only DB,
migration and web:

```powershell
docker compose build web
docker compose up -d db migrate web
docker compose ps migrate
```

`migrate` must show `Exited (0)`. Then check:

- `/board`: select text or a link and drag it into a column; no
  `jobs.updateStatus` request and no error. A same-column drop also makes no
  request. A normal card drag still moves the card and persists.
- The `planOptimisticMove` unit test is the required proof for the undefined
  target cache; a manual simulation of one failed column is optional because
  the seven list queries are batched. Do not claim a manual check you did not
  perform.
- If the database has more than 25 jobs, open `/?limit=25`, throttle the
  network, click Next, and confirm Next/Previous are disabled while
  `"Updating…"` is visible and the cursor does not change. If there are fewer
  than 26 jobs, report `not run — not enough rows`; the
  `derivePaginationState` unit test covers the state.

If no browser is available, state that plainly.

---

## 6. NOTES.md

Add a short `## Review fixes — task 6 board + task 5 pagination` section (or
append to the task 6 session notes) with:

- files touched;
- the two board guards (`planOptimisticMove`, `canDropOnColumn`);
- the table pagination guard (`derivePaginationState`), real cursor
  validation, and the new predicate tests;
- a verification table with the exact commands and results;
- any manual check that was not run and why;
- a note that NOTE items 3-5 (task 6) and 4-9 (task 5) remain optional and
  were not fixed.

Keep the task 6 checkbox checked if all checks pass. Update the current status
only if a check fails. Do not commit anything.

---

## 7. Report format

Reply with exactly this shape, short and factual:

```text
Review fixes complete.

Fixed:
- Board optimistic move: <one line>
- Board drop guard: <one line>
- Table stale cursor: <one line>
- Cursor validation: <one line>
- Predicate tests: <one line>

Files:
- <created/edited paths>

Verification:
- typecheck: <pass/fail>
- lint: <pass/fail>
- unit tests: <N passed>
- build: <pass/fail>
- manual UI: <pass/not run — reason>

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP
