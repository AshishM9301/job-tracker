# Task 6 — kanban + status history + job detail

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Implement **only NOTES.md task 6**. Read this whole prompt, then
`SPEC.md` §0, §5.1, §5.2, §9, §10, §12 (decisions 3, 5 and 14) and `NOTES.md`
task 6 + Conventions before editing anything.

Do not start task 7, 8, 9 or 10. The scheduler, worker, Gmail, Ollama, Redis,
CSV export, table view, filters and `/emails` stay untouched.

---

## 1. Goal

Implement the kanban board and the job detail page over the existing Postgres
data, backed by three tRPC procedures: `jobs.byId`, `jobs.update` and
`jobs.updateStatus`. The definition of done is the task 6 bullet list in
`NOTES.md`.

Deliver:

1. `jobs.byId` — job detail plus status history in `changed_at` order.
2. `jobs.update` — partial update of user-owned fields (notes is the primary UI
   use), with no status change and no history row.
3. `jobs.updateStatus` — transactional status change, exactly one history row
   on a real change, none on a no-op, `applied_at` on the first `applied`.
4. `/board` — seven status columns, drag-and-drop, accessible status fallback,
   optimistic updates and rollback.
5. `/jobs/[id]` — header, status selector with optional note, debounced notes,
   timeline, applied date, source and email id.
6. Unit tests for the pure helpers and an HTTP smoke test against seeded fake
   rows.

---

## 2. Hard rules (non-negotiable)

- **Scope.** Only the files in §3. If a change outside them is needed, stop and
  report instead of editing.
- **No task 7+ work.** `jobs.create`, `jobs.delete` and `emails.list` keep
  throwing `NOT_IMPLEMENTED`. Do not touch the scheduler, CSV export, filters,
  table view, worker, Gmail, Ollama, Redis or drafts.
- **No schema or migration changes.** `jobs` and `status_history` already have
  every column and index needed. Do not edit `web/src/server/db/schema.ts` or
  `web/drizzle/`.
- **No new dependencies.** Use native HTML5 drag-and-drop plus a status
  `<select>` fallback. Do not add dnd-kit, react-hook-form, date-fns, an icon
  package or a UI library. `package.json` and `package-lock.json` stay
  unchanged.
- **Server is authoritative.** The board may optimistically move a card, but it
  must invalidate and reconcile. The timeline renders the server order; do not
  re-sort it in React.
- **Privacy.** The detail page shows job fields only. It may show `apply_email`
  and `email_id`; it must never fetch or render email bodies, subjects or
  senders. Do not render `draft_id`. Do not create a `mailto:` link or any send
  path.
- **Secrets.** Never print, `Get-Content`, `cat` or echo `.env`. Never read or
  write `secrets/`. Never run `docker compose config` or
  `docker compose exec db env`. If a command or error prints a connection
  string or password, do not paste it into NOTES or the report.
- **DB.** Never add a host port for `db`; never run `TRUNCATE`, `DROP` or
  `down -v`. The smoke test may insert only rows with a unique
  `task6-<uuid>-` prefix and must delete only those rows.
- **Web binding.** Keep the compose mapping
  `127.0.0.1:${WEB_PORT:-3000}:3000`. Do not bind to `0.0.0.0`.
- **No commits.** The directory is a git repository; leave the work
  uncommitted. Do not `git add` or `git commit`.
- **Do not stop unrelated containers.** Another project may hold port 3000. If
  it does, set `$env:WEB_PORT=3001` for this session and use that URL; never
  stop the other project.
- **Containers only.** No host `npm`, `npx`, `node`, `tsc`, `vitest`, `psql` or
  Python. Do not run the worker; it mounts secrets.

---

## 3. Scope — files that may be edited

Create:

- `web/src/lib/job-status.ts` — `JOB_STATUS_ORDER`, `isJobStatus`.
- `web/src/lib/board.ts` — `boardListInput`, `compareJobs`,
  `insertJobSorted`, `removeJob`, `moveStats`.
- `web/src/lib/notes.ts` — `normalizeNotes`.
- `web/src/lib/format.ts` — deterministic UTC date/time formatters.
- `web/src/lib/trpc-error.ts` — extract a tRPC error code from `unknown`.
- `web/src/server/jobs/map.ts` — row → contract mapping.
- `web/src/server/jobs/errors.ts` — unique-violation detection.
- `web/src/server/jobs/patch.ts` — pure `buildJobPatch`.
- `web/src/server/jobs/detail.ts` — `getJobById`.
- `web/src/server/jobs/mutations.ts` — `updateJob`, `updateJobStatus`.
- `web/src/components/board/BoardView.tsx`
- `web/src/components/board/BoardColumn.tsx`
- `web/src/components/board/JobCard.tsx`
- `web/src/components/jobs/JobDetailView.tsx`
- `web/src/components/jobs/StatusHistoryTimeline.tsx`
- `web/src/components/jobs/NotesEditor.tsx`
- `web/src/components/jobs/StatusUpdateForm.tsx`
- `web/src/app/jobs/[id]/not-found.tsx`
- Tests: `web/src/lib/{board,job-status,notes,format}.test.ts`,
  `web/src/server/jobs/{map,patch,errors}.test.ts`.

Edit:

- `web/src/server/trpc/contracts.ts` — **one line only**:
  `jobUpdateStatusOutputSchema.history` becomes
  `statusHistoryEntrySchema.nullable()`.
- `web/src/server/trpc/routers/jobs.ts` — implement `byId`, `update` and
  `updateStatus`; leave `create` and `delete` as `NOT_IMPLEMENTED`.
- `web/src/app/board/page.tsx` — real board page.
- `web/src/app/jobs/[id]/page.tsx` — real detail page shell.
- `SPEC.md` — update the `jobs.updateStatus` row in §9 and add one behaviour
  note for `history: null`.
- `NOTES.md` — checkbox, current status, session notes, verification.

Temporary (create, run, then delete):

- `web/scripts/seed-task6.sql`
- `web/scripts/verify-task6.mjs`

Do **not** edit `schema.ts`, `drizzle/`, `queries.ts`, `filters.ts`,
`cursor.ts`, `csv.ts`, `job-list-params.ts`, `JobsView`, `JobsTable`,
`FilterBar`, `Pagination`, `JobStatusBadge`, `page.tsx`, `layout.tsx`,
`globals.css`, `docker-compose.yml`, `web/Dockerfile`, `next.config.ts`,
`package.json`, `package-lock.json`, any worker file, or
`scripts/gmail_auth.py`.

### Why one contract line changes

Task 6 requires a no-op status drop to append **no** history row, but
`jobUpdateStatusOutputSchema` currently requires a non-null `history` entry.
Returning an older entry would be a lie; synthesising one would invent data.
Change `history` to nullable: `null` means "the requested status equalled the
current status, so nothing was written". This is the only contract change
allowed. Update `SPEC.md` §9 to match and record the decision in `NOTES.md`.
If you believe another contract change is required, stop and report.

---

## 4. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- This is a web task: all checks run in containers. Use the **web builder
  image** (`docker build --target builder -t job-tracker-web-builder ./web`)
  for typecheck/lint/test/build, and the compose `db`, `migrate`, `web`
  services for the app and smoke test.
- Rebuild `job-tracker-web-builder` after every edit to `web/`; the image bakes
  in the source.
- Start only `db`, `migrate` and `web`:
  `docker compose up -d db migrate web`. Do not run bare
  `docker compose up` (the worker would start and mount secrets).
- The web service derives `DATABASE_URL` from `POSTGRES_*` in compose. Do not
  print it.
- Leave the stack as you found it. If you start `web` only for verification,
  you may leave it running and report the URL; do not stop unrelated
  containers. Never run `docker compose down -v`.

---

## 5. Contracts and behaviour

### 5.1 `jobs.byId`

- Input `{ id: uuid }`, output `JobDetail`.
- Query the job by id. If missing, throw `TRPCError` `NOT_FOUND` with
  `"Job not found."`.
- Query `status_history` for that job ordered by
  `changed_at ASC, id ASC`. Do not re-sort in the component.
- Map explicitly to `jobDetailSchema`:
  - all `JobSummary` fields as stored;
  - `postedDate` as `YYYY-MM-DD` or `null`;
  - `appliedAt`, `createdAt`, `updatedAt`, `changedAt` as ISO strings;
  - `applyEmail`, `emailId`, `draftId`, `notes` as stored;
  - history ids as numbers.
- `getDb()` is called inside the function, never at module load. Do not open a
  connection during `next build`.
- Never expose `dedupe_key` or any SQL/connection detail.

### 5.2 `jobs.update`

- Input `jobUpdateInputSchema`, output `JobSummary`.
- Allowed fields: `title`, `company`, `location`, `link`, `applyEmail`,
  `postedDate`, `notes`. Status is not updatable here.
- Run in one transaction. `SELECT ... FOR UPDATE` the job row first; missing →
  `NOT_FOUND`.
- `buildJobPatch(input, current)` is pure and returns only **actual** changes:
  - If no recognised field is present → `BAD_REQUEST` `"No fields to update."`.
  - Compare each provided value with the current row. `null` clears nullable
    fields (`location`, `link`, `applyEmail`, `postedDate`, `notes`).
  - `notes`: `null`, `""` or whitespace-only becomes `null`; non-empty text is
    preserved. Max 10,000 is enforced by zod.
  - `postedDate`: validate a real calendar date with `parseDateOnly` from
    `./filters`; `2026-02-31` → `BAD_REQUEST`; `null` clears.
  - If fields were provided but all equal the current values, return the
    current summary without writing and without bumping `updated_at`.
- On a real change: update only the patch plus `updatedAt: new Date()`;
  `returning()` the row and map it.
- Do **not** touch `status`, `appliedAt`, `dedupeKey`, `draftId`, `emailId`,
  `source` or `createdAt`.
- A `jobs_link_unique` violation (Postgres code `23505`) → `TRPCError`
  `CONFLICT` `"Another job already uses this link."`. The transaction rolls
  back. Walk `error.cause` as well as the error itself, because Drizzle/pg may
  wrap the original error. Never expose SQL.
- No `status_history` row is written by this procedure.

### 5.3 `jobs.updateStatus`

- Input `{ id, status, note? }`; output
  `{ job: JobSummary, history: StatusHistoryEntry | null }`.
- Run in one transaction. `SELECT ... FOR UPDATE` the job row first; missing →
  `NOT_FOUND`.
- If `current.status === input.status`:
  - return `{ job: toJobSummary(current), history: null }`;
  - do not update `updated_at`, do not touch `applied_at`, do not insert
    history.
- Otherwise:
  - take `now = new Date()` **after** the lock;
  - `appliedAt` becomes `now` only when `input.status === "applied"` and
    `current.appliedAt === null`; otherwise keep the stored value (never clear
    it);
  - update `status`, `appliedAt`, `updatedAt: now`, returning the row;
  - insert one `status_history` row with `jobId`, `status`,
    `note` (`trim()`; empty → `null`), and `changedAt: now`;
  - return the mapped summary and the returned history entry.
- No transition matrix: any status may follow any status.
- The explicit `changedAt: now` avoids Postgres `now()` (transaction start)
  ordering races when two status writes wait on the same row.
- If the history insert fails, the status update must roll back too.

### 5.4 Board data and optimistic updates

- `/board` is a server component that renders `<BoardView />` (client). No
  `useSearchParams`, so no Suspense boundary is required.
- Seven columns in `JOB_STATUS_ORDER` (lifecycle order:
  `new`, `saved`, `applied`, `screening`, `interview`, `offer`, `rejected`).
- Each column queries `jobs.list` with the exact input from
  `boardListInput(status)`:
  `{ status: [status], sort: "created_at", dir: "desc", limit: 100 }`.
  The seven queries are batched by the existing `httpBatchLink`.
- `jobs.stats` supplies global column counts. If a column's `nextCursor` is
  non-null or the stat count is greater than the rendered cards, show
  "Showing first 100 of N". This 100-per-column cap is an accepted v1
  limitation; record it.
- Card contents: title (link to `/jobs/[id]`), company, location, source,
  added date. The column header shows the status badge and count; do not
  duplicate the badge on every card.
- Native drag-and-drop:
  - card `draggable`, `dataTransfer.setData("text/plain", job.id)`,
    `effectAllowed = "move"`;
  - column `onDragOver` calls `preventDefault` and highlights; `onDrop` moves
    the card; use a drag-enter counter so child elements do not clear the
    highlight;
  - same-column drop is ignored in the UI and must not call the API;
  - set `draggable={false}` on the title link so dragging the card does not
    start a link drag;
  - accessible fallback: a status `<select>` on every card with an
    `aria-label` such as "Move Backend Engineer to another status". It calls
    the same move function. Native DnD is desktop-only; the select is the
    keyboard/touch path. Record this.
- Optimistic update on `jobs.updateStatus`:
  - `onMutate`: snapshot all seven `jobs.list` caches and the `jobs.stats`
    cache; find the source status by scanning the caches for the job id;
    remove the job from the source column, insert it into the target column
    sorted by `createdAt DESC, id DESC`, slice to 100; update stats by
    decrementing the source and incrementing the target; return the snapshots
    as context.
  - `onError`: restore the snapshots that exist, show
    `role="alert"` "Could not move the job. Please try again."; on
    `NOT_FOUND`, invalidate instead and say the job no longer exists.
  - `onSettled`: invalidate all `jobs.list` and `jobs.stats` queries.
  - Disable dragging and the status select while a move is pending.
  - Do not depend on internal React Query keys; use the generated tRPC utils
    with `boardListInput(status)`.
- Per-column loading skeleton, empty state and inline error with Retry. A
  stats failure must not hide the columns.
- Use only existing Tailwind classes; horizontal scroll with seven minimum-width
  columns and vertical scroll inside tall columns.

### 5.5 Detail page

- `web/src/app/jobs/[id]/page.tsx` validates `id` with
  `jobIdInputSchema.safeParse`; invalid → `notFound()`. Render
  `<JobDetailView jobId={id} />` inside a local `not-found.tsx` fallback.
- `JobDetailView` queries `jobs.byId` with `retry: false`; skeleton while
  pending; `NOT_FOUND` → "Job not found" with a link back; other errors →
  generic message + Retry. Never render raw SQL/DB text.
- Header: back link, title, company, location, status badge, source, external
  posting link (`target="_blank"`, `rel="noreferrer noopener"`, stored URL
  unchanged), apply email as **plain text** (no `mailto:`), email id
  (monospace, truncated with `title`), added date, applied date, posted date
  when non-null. Do not render `draft_id`.
- `StatusUpdateForm`: a `<form>` with a seven-status `<select>` (raw lowercase
  values, CSS `capitalize`), an optional note input (`maxLength={2000}`,
  labelled "Note (optional)", helper "Recorded only when the status changes")
  and a submit button. Disable submit when the selected status equals the
  current status. On success: clear the note, invalidate `jobs.byId`,
  `jobs.list` and `jobs.stats`, show "Status updated."; if the API returns
  `history: null`, show "Status unchanged." Sync the select when
  `job.status` changes. Handle `NOT_FOUND` and generic errors.
- `NotesEditor`: controlled textarea, `maxLength={10000}`, placeholder
  "Add notes…". Debounce 700 ms; flush on blur. Serialize saves: only one
  request in flight; if the latest value changed while it was in flight, save
  again after success. Empty/whitespace-only → `null`. Show
  "Unsaved changes", "Saving…", "Saved" or "Could not save" with a Retry
  button in an `aria-live="polite"` region. On success update the cached
  `jobs.byId` notes locally; do **not** invalidate/refetch `byId` on every
  save, because a refetch could overwrite in-flight typing. Clear the timer on
  unmount; do not set state after unmount.
- `StatusHistoryTimeline`: `<ol>` in the server order. Each entry: status
  badge, note (when present), formatted `changedAt` in a `<time>` element.
  Empty state: "No status history yet." Do not invent an entry for jobs whose
  history is empty.
- Dates: `formatDateTimeUtc` uses an explicit locale (`en-GB`) and
  `timeZone: "UTC"`; `postedDate` is rendered as the stored `YYYY-MM-DD`
  string without a timezone shift.
- Layout: header, status form, notes, timeline. Stack on mobile; use the
  existing neutral/dark Tailwind style and visible focus rings.

### 5.6 Errors

- Keep the router's `run()` wrapper. It must preserve `TRPCError` and map
  unknown errors to `INTERNAL_SERVER_ERROR` with a generic message; log only
  the error class/name.
- `NOT_FOUND` for missing jobs; `BAD_REQUEST` for an empty patch or an
  impossible date; `CONFLICT` for a duplicate link.
- The UI must never show SQL, constraint names, connection strings or stack
  traces.

---

## 6. Numbered implementation steps

1. **Read and confirm.** Read the files in §3 plus `contracts.ts`,
   `schema.ts`, `client.ts`, `queries.ts`, `filters.ts`, `JobStatusBadge.tsx`,
   `JobsView.tsx`, `JobsTable.tsx`, `page.tsx`, `layout.tsx`,
   `providers.tsx`, `package.json` and `docker-compose.yml`. Confirm the schema
   already has every column and index. Do not change it.

2. **Make the one contract change.** In `contracts.ts`, make
   `jobUpdateStatusOutputSchema.history` nullable. Update the
   `jobs.updateStatus` row in `SPEC.md` §9 to
   `{ job: JobSummary, history: StatusHistoryEntry | null }` and add a short
   note that `null` means no-op. Do not change any input or other output.

3. **Implement the pure helpers.**
   - `lib/job-status.ts`: the ordered status tuple and an `isJobStatus` guard.
   - `lib/notes.ts`: `normalizeNotes(value)` — `null`/`undefined`/empty/
     whitespace-only → `null`; otherwise return the text unchanged.
   - `lib/format.ts`: `formatDateTimeUtc(iso)` and a date-only pass-through.
   - `lib/trpc-error.ts`: `trpcErrorCode(error: unknown)`.
   - `lib/board.ts`: `boardListInput`, `compareJobs`, `insertJobSorted`,
     `removeJob`, `moveStats`. Keep them pure; no React imports.

4. **Implement the server helpers.**
   - `server/jobs/map.ts`: `toJobSummary`, `toStatusHistoryEntry`,
     `toJobDetail` with explicit ISO conversions.
   - `server/jobs/errors.ts`: `isUniqueViolation(error, constraint)` that
     checks code `23505` and the constraint name or message, walking `cause`.
   - `server/jobs/patch.ts`: `buildJobPatch(input, current)` per §5.2, using
     `normalizeNotes` and `parseDateOnly`.

5. **Implement the procedures.**
   - `server/jobs/detail.ts`: `getJobById`.
   - `server/jobs/mutations.ts`: `updateJob`, `updateJobStatus` with the
     transactions, `FOR UPDATE`, `applied_at` and history rules in §5.2/§5.3.
   - `routers/jobs.ts`: wire `byId`, `update`, `updateStatus` through `run()`;
     keep `create` and `delete` as `NOT_IMPLEMENTED`.

6. **Write the unit tests.** Cover the cases in §7.1 before building the UI,
   so the helpers are stable.

7. **Build the board.**
   - `BoardView`: stats query, mutation, drag state, optimistic callbacks,
     global error, seven `BoardColumn`s.
   - `BoardColumn`: per-status query, header/badge/count, drag highlight,
     loading/empty/error states, cap hint.
   - `JobCard`: content, detail link, draggable card, status select fallback,
     pending/disabled state.
   - Replace `web/src/app/board/page.tsx` with the real page.

8. **Build the detail page.**
   - `JobDetailView`: query, header, error/not-found states, composition.
   - `StatusUpdateForm`, `NotesEditor`, `StatusHistoryTimeline`.
   - Replace `web/src/app/jobs/[id]/page.tsx`; add `not-found.tsx`.

9. **Run the checks.** Typecheck, lint, unit tests and build in the builder
   image. Fix all failures. Do not skip lint.

10. **Run the HTTP smoke test.** Create the seed SQL and verify script from
    §7.2/§7.3, run them in containers, and clean up only the prefixed rows.

11. **Do the manual UI check** in §7.4 if a browser is available. If not,
    state that plainly; do not claim a check you did not perform.

12. **Update `NOTES.md`** per §8, then report and end with `STOP`.

---

## 7. Tests to run

### 7.1 Unit tests

- `web/src/lib/job-status.test.ts`
  - `JOB_STATUS_ORDER` has exactly the seven lifecycle values in order and
    equals `jobStatusSchema.options`.
  - `isJobStatus` accepts all seven and rejects `"unknown"`, `""`, `null`.
- `web/src/lib/notes.test.ts`
  - `null`, `undefined`, `""`, `"   "`, `"\n\t"` → `null`.
  - `"hello"`, `"  hello  "`, multi-line text → returned unchanged.
- `web/src/lib/format.test.ts`
  - A fixed ISO timestamp formats deterministically in UTC with `en-GB`.
  - A date-only value is returned without a timezone shift.
- `web/src/lib/board.test.ts`
  - `boardListInput("applied")` is exactly
    `{ status: ["applied"], sort: "created_at", dir: "desc", limit: 100 }`.
  - `compareJobs` orders newer `createdAt` first and breaks ties by id
    descending.
  - `insertJobSorted` inserts in the right place, does not mutate the input,
    and does not duplicate an existing id.
  - `removeJob` removes only the matching id and returns a new array.
  - `moveStats` decrements the source and increments the target; same status
    returns the same stats; counts never go below zero.
- `web/src/server/jobs/errors.test.ts`
  - `23505` with the exact constraint, a message fallback, and a nested
    `cause` all return true.
  - Other codes, null, strings and unrelated constraints return false.
- `web/src/server/jobs/patch.test.ts`
  - No fields → `BAD_REQUEST`.
  - All provided values equal the current row → empty patch.
  - Changed title/company/location/link/applyEmail are included.
  - `notes: ""`/whitespace → `{ notes: null }`; non-empty notes preserved.
  - `postedDate: null` clears; a valid date is included; `2026-02-31` →
    `BAD_REQUEST`.
  - `undefined` fields never clear or overwrite.
- `web/src/server/jobs/map.test.ts`
  - Summary maps nulls and ISO dates correctly.
  - Detail includes notes, apply email, email id, draft id, updatedAt and
    history.
  - History ids/statuses/notes/dates map correctly.

No React component tests, Jest, Playwright or Testing Library. Do not test the
5,000-row CSV guard or any task 5 behaviour.

### 7.2 Seed dataset (fake rows only)

Create `web/scripts/seed-task6.sql`. Replace `__PREFIX__` with a per-run
`task6-<uuid>` string. Use these exact rows; do not touch other rows.

| dedupe_key | title | company | location | link | apply_email | source | status | email_id | created_at |
|---|---|---|---|---|---|---|---|---|---|
| `__PREFIX__-a` | Backend Engineer | Acme | Remote | `https://example.com/jobs/__PREFIX__-a` | `apply@acme.example` | linkedin | new | `task6-email-a` | `2026-11-20T10:00:00Z` |
| `__PREFIX__-b` | Frontend Engineer | Beta | Berlin | `https://example.com/jobs/__PREFIX__-b` | NULL | indeed | saved | `task6-email-b` | `2026-11-21T10:00:00Z` |

Insert matching history:

- A: one `new` row at `2026-11-20T10:00:00Z`.
- B: `new` at `2026-11-21T10:00:00Z`, then `saved` at
  `2026-11-22T10:00:00Z`.

Leave `notes` and `posted_date` NULL. Use `ON DELETE CASCADE` for cleanup by
deleting only jobs whose `dedupe_key` starts with the prefix.

### 7.3 HTTP smoke assertions

`web/scripts/verify-task6.mjs` uses Node 22 `fetch` and
`node:assert/strict`. Read `BASE_URL` and `PREFIX` from env; print only
pass/fail counts and short labels. Call procedures with
`POST ${BASE_URL}/api/trpc/<name>?batch=1`, body
`{"0":{"json": <input>}}`, and parse `payload[0]`. On error assert
`error.json.data.code`; do not print full payloads.

Resolve the two job ids by calling `jobs.list` with `q: "Backend Engineer"` /
`q: "Frontend Engineer"` and finding the item whose `link` contains `PREFIX`.
Assert exactly one match each.

Assert:

1. `jobs.byId` A: status `new`, title/company/link/applyEmail/emailId as
   seeded, notes null, history length 1 with `new`.
2. `jobs.updateStatus` A → `applied`, note `"Applied via smoke"`: job status
   applied, `appliedAt` non-null, returned history status applied and note
   preserved. Save the applied timestamp.
3. `jobs.byId` A: history length 2, statuses `["new","applied"]`; appliedAt
   equals the saved value.
4. `jobs.updateStatus` A → `interview`: history length 3, statuses
   `["new","applied","interview"]`; appliedAt unchanged.
5. `jobs.updateStatus` A → `interview` again: `history === null`, status still
   interview, byId history length still 3.
6. `jobs.update` A `{ notes: "First note" }`: byId notes `"First note"`,
   history length still 3.
7. `jobs.update` A `{ notes: "   " }`: byId notes null.
8. `jobs.update` A with title `"Senior Backend Engineer"`, company
   `"Acme Corp"`, location null, link
   `https://example.com/jobs/<prefix>-a2`, applyEmail
   `"hiring@acme.example"`, postedDate `"2026-11-01"`: all fields reflected,
   history length still 3.
9. `jobs.update` A `{ link: B.link }`: error code `CONFLICT`; byId A still has
   the `-a2` link.
10. `jobs.update` A `{ postedDate: "2026-02-31" }`: `BAD_REQUEST`; byId
    postedDate still `"2026-11-01"`.
11. `jobs.update` A `{}`: `BAD_REQUEST`.
12. `jobs.byId`, `jobs.update` and `jobs.updateStatus` with a random UUID:
    `NOT_FOUND`.
13. `jobs.updateStatus` A → `applied` again: returned history non-null,
    appliedAt still equals the first saved value; byId history length 4,
    statuses `["new","applied","interview","applied"]`.
14. `jobs.list` with `status: ["applied"]` includes A; with `status: ["saved"]`
    includes B.
15. `jobs.byId` B: history length 2, statuses `["new","saved"]` in that order.

### 7.4 Commands (PowerShell, one at a time)

Build the check image (runs `npm ci` and `next build` inside):

```powershell
docker build --target builder -t job-tracker-web-builder ./web
```

Typecheck, lint, unit tests, build:

```powershell
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run build
```

Build the runtime web image and start only DB, migration and web:

```powershell
docker compose build web
docker compose up -d db migrate web
docker compose ps migrate
```

`migrate` must show `Exited (0)`. Wait for web, then seed and run the smoke
script:

```powershell
$prefix = "task6-" + [guid]::NewGuid().ToString("N")
$sql = (Get-Content web/scripts/seed-task6.sql -Raw).Replace("__PREFIX__", $prefix)
$sql | docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'

docker run --rm --network job-tracker_internal `
  -e BASE_URL=http://web:3000 -e PREFIX=$prefix `
  -v "${PWD}/web/scripts:/scripts:ro" `
  node:22-alpine node /scripts/verify-task6.mjs
```

Do the manual check in §7.5 **before** deleting the rows. Then clean up:

```powershell
"DELETE FROM jobs WHERE dedupe_key LIKE '$prefix-%';" |
  docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'
"SELECT count(*) FROM jobs WHERE dedupe_key LIKE '$prefix-%';" |
  docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA'
```

The count must be `0`. If you cannot do the manual check, clean up immediately
and say so. If port 3000 is taken by another project, set
`$env:WEB_PORT=3001` before `docker compose up -d web` and use
`http://127.0.0.1:3001` for the browser check; the smoke URL stays
`http://web:3000`.

### 7.5 Manual UI checklist

Open `http://127.0.0.1:3000/board`:

- seven columns in lifecycle order; both seeded cards appear; counts match;
- drag A from `new` to `applied`: the card moves immediately, counts update,
  and a reload keeps it in `applied`;
- open A's detail: timeline shows `new` then `applied`, in order;
- drag A onto `applied` again: no new history row (same-column drop ignored);
- use B's card status select to move `saved` → `interview`: the card moves and
  B's detail timeline shows `new`, `saved`, `interview`;
- open A's detail: status form select `offer`, note "Offer received", submit;
  the timeline adds `offer`; the applied date is unchanged;
- type notes, wait for "Saved", reload and confirm the text persists; clear
  the notes, blur, reload and confirm empty;
- the posting link opens the stored URL; apply email and email id are visible;
  no `mailto:` link;
- `/jobs/not-a-uuid` shows the local not-found page; a random valid UUID shows
  the "Job not found" state;
- no email body, subject or sender appears anywhere; no console errors.

If no browser is available, state that in the report and rely on the HTTP
smoke test + typecheck/build. Do not claim a manual check you did not perform.

---

## 8. NOTES.md update and report

### 8.1 NOTES.md

- Mark `### [ ] 6. dashboard: kanban + status history + job detail` as `[x]`.
- Current status: "Tasks 1–6 complete"; next action: task 7.
- Add `## Session notes — task 6 (kanban, status history, job detail)` with:
  - files touched;
  - decisions: nullable `history` on a no-op, native DnD + status select,
    100-cards-per-column cap, optimistic snapshot/rollback, notes debounce/
    flush/serialisation, `applied_at` first-only, explicit `changedAt` after
    the row lock, link-conflict `CONFLICT`, `updated_at` only on real change,
    no new dependencies, no `mailto:`;
  - a verification table with the exact commands and results;
  - any deviation, skipped check or limitation (touch DnD, 100 cap, client
    navigation during the notes debounce, no component tests).
- Under task 7, note that scheduling and CSV re-verification remain; task 6
  did not touch either.
- Do not commit anything.

### 8.2 Report format

Reply with exactly this shape, short and factual:

```text
Task 6 complete.

Implemented:
- <one line per deliverable>

Files:
- <created/edited paths, grouped>

Verification:
- typecheck: <pass/fail>
- lint: <pass/fail>
- unit tests: <N passed>
- build: <pass/fail>
- HTTP smoke: <pass/fail, counts>
- manual UI: <pass/not run — reason>
- DB cleanup: <2 rows deleted / other>

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP
