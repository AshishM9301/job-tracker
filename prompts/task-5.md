# Task 5 — dashboard table view + filters

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Implement **only NOTES.md task 5**. Read this whole prompt, then
`SPEC.md` §0, §5.1, §9, §10, §11, §12 (decisions 23 and 27) and `NOTES.md`
task 5 + Conventions before editing anything.

Do not start task 6, 7, 8 or 9. The kanban, job detail page, status mutations,
scheduler, worker, Gmail and Ollama stay untouched.

---

## 1. Goal

A working `/` table view over the real Postgres data, backed by server-side
`jobs.list` and `jobs.stats`, with URL-driven filters/search/sort/pagination and
a filtered CSV export. The definition of done is the task 5 bullet list in
`NOTES.md`.

Deliver:

1. `jobs.list` — server-side filtering, sorting, keyset pagination.
2. `jobs.stats` — global total plus counts for all seven statuses.
3. `jobs.exportCsv` — the same filters as the table, 5,000-row guard, RFC 4180
   escaping.
4. `/` — search (debounced), status/source/company/date filters, sortable
   headers, pagination, loading/empty/error states, status badges, CSV download.
5. URL query state that is shareable and reload-safe.
6. Unit tests for the pure helpers and an end-to-end HTTP smoke test against
   seeded fake rows.

---

## 2. Hard rules (non-negotiable)

- **Scope.** Only the files listed in §3. If a change outside them is needed,
  stop and report instead of editing.
- **No task 6/7 work.** `jobs.byId`, `jobs.create`, `jobs.update`,
  `jobs.updateStatus`, `jobs.delete` and `emails.list` keep throwing
  `NOT_IMPLEMENTED`. Do not implement `/board`, `/jobs/[id]` or `/emails`;
  linking a row to the existing detail placeholder is fine. Do not touch
  `worker/`, `scripts/gmail_auth.py`, `scheduler.py` or migrations.
- **No schema or migration changes.** The current `jobs` schema already has
  everything needed. Do not edit `web/src/server/db/schema.ts` or
  `web/drizzle/`.
- **No link normalization in the web app.** The worker already stores the
  normalized `jobs.link` and deduplicates on `dedupe_key`. Render and export
  `jobs.link` exactly as stored. Never reconstruct a URL from `email_id`,
  `dedupe_key` or raw tracking parameters. Do not add `utm_*`/`trk` stripping in
  TypeScript.
- **No client-side filtering/sorting.** The server is authoritative. The UI
  must not re-filter or re-sort the returned page.
- **Privacy.** The dashboard shows job fields only: title, company, location,
  link, source, status, dates. It never fetches or renders email bodies,
  subjects, senders or `apply_email` in this task. No Gmail, no Ollama, no real
  mailbox.
- **Secrets.** Never print, `Get-Content`, `cat` or echo `.env`. Never read or
  write `secrets/`. Never run `docker compose config` (it renders `.env`
  values). Never run `docker compose exec db env`. If a command or error prints
  a connection string or password, do not paste it into NOTES or the report.
- **DB.** Never add a host port for `db`; never run `TRUNCATE`, `DROP`, or
  `down -v`. The smoke test may insert only rows with a unique
  `task5-<uuid>-` prefix and must delete only those rows.
- **Web binding.** Keep the compose mapping `127.0.0.1:${WEB_PORT:-3000}:3000`.
  Do not bind to `0.0.0.0`.
- **No commits.** The directory is not a git repository. Do not `git init`,
  `git add` or `git commit`.
- **Do not stop unrelated containers.** Another project may hold port 3000. If
  it does, set `$env:WEB_PORT=3001` for this session and use that URL; never
  stop the other project.

---

## 3. Scope — files that may be edited

Create:

- `web/src/server/jobs/filters.ts` — filter/date helpers and the Drizzle
  `where` builder.
- `web/src/server/jobs/cursor.ts` — opaque keyset cursor encode/decode/validate.
- `web/src/server/jobs/csv.ts` — RFC 4180 escaping, header, filename.
- `web/src/server/jobs/queries.ts` — `listJobs`, `getJobStats`, `exportJobsCsv`.
- `web/src/lib/job-list-params.ts` — pure URL search-param parse/serialize.
- `web/src/components/jobs/JobStatusBadge.tsx`
- `web/src/components/jobs/FilterBar.tsx`
- `web/src/components/jobs/JobsTable.tsx`
- `web/src/components/jobs/Pagination.tsx`
- `web/src/components/jobs/JobsView.tsx`
- `web/src/**/*.test.ts` — only the pure-helper tests listed in §6 step 10.
- `web/vitest.config.ts`

Edit:

- `web/src/server/trpc/routers/jobs.ts` — implement `list`, `stats` and
  `exportCsv`; leave the other procedures as `NOT_IMPLEMENTED`.
- `web/src/app/page.tsx` — replace the placeholder with the real table page.
- `web/package.json` + `web/package-lock.json` — add `vitest` and a `test`
  script. This is the only new dependency.
- `NOTES.md` — task 5 checkbox, current status, session notes, verification.

Temporary (create, run, then delete):

- `web/scripts/seed-task5.sql`
- `web/scripts/verify-task5.mjs`

Do **not** edit `contracts.ts`, `trpc.ts`, `root.ts`, `schema.ts`, `layout.tsx`,
`globals.css`, `docker-compose.yml`, `web/Dockerfile`, `next.config.ts` or any
worker file. The contracts and schema are already correct. If you believe a
contract change is required, stop and report.

### Why `jobs.exportCsv` is in this task

`NOTES.md` task 5's Done-when requires a correct filtered CSV export, while
task 7's Do line also mentions `exportCsv`. Resolve the overlap by implementing
`jobs.exportCsv` here as a thin reuse of the same filter builder. Task 7 will
only add scheduling and re-verify the export. Record this in `NOTES.md` under
task 5 and task 7. Do not touch the scheduler.

---

## 4. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- **Everything runs in containers; nothing on the host.** This is a web task,
  so the equivalent of the usual "worker container" rule is the **web builder
  container** and the `web`/`db` compose services. Do not run `npm`, `npx`,
  `node`, `tsc`, `vitest`, `psql` or Python on the host. Do not modify or run
  the Python worker for this task.
- `docker compose run` is preferred for service commands. For the standalone
  check image, use `docker build --target builder -t job-tracker-web-builder
  ./web`; it has the source, dev dependencies and Vitest. The `runner` image is
  production-only and has no dev dependencies.
- Rebuild `job-tracker-web-builder` after every edit to `web/`; the image bakes
  in the source.
- Do not run bare `docker compose up` (the worker would start and mount
  secrets). Start only `db`, `migrate` and `web`:
  `docker compose up -d db migrate web`.
- The web service derives `DATABASE_URL` from `POSTGRES_*` in compose. Do not
  print it.
- Leave the stack as you found it. If you start `web` only for verification,
  you may leave it running and report the URL; do not stop unrelated
  containers. Never run `docker compose down -v`.

---

## 5. Contracts and decisions

### 5.1 `jobs.list` filters

`jobListInputSchema` is authoritative. Combine fields with **AND**; each array
filter is **OR** internally.

| Input | Behaviour |
|---|---|
| `q` | Case-insensitive literal substring in `title`, `company` or `location`. Trim; empty means no filter. Use `strpos(lower(...), lower($q)) > 0` or an escaped `ILIKE`; `%` and `_` in user input must be literal, never wildcards. |
| `status` | `jobs.status IN (...)`; enum values already validated by zod. |
| `source` | `jobs.source IN (...)`; free strings, not restricted to `JOB_SOURCES` at the server. |
| `company` | Case-insensitive **exact** match: `lower(jobs.company) IN (lower(each))`. Trim values and drop empties. |
| `from` | Inclusive lower bound on `jobs.created_at`, UTC midnight. |
| `to` | Inclusive upper bound on `jobs.created_at`, i.e. `< (to + 1 day)` UTC midnight. |

**Date range target.** Apply `from`/`to` to `jobs.created_at`, not
`posted_date`. `posted_date` is always `NULL` in v1 (SPEC decision 27), so a
`posted_date` range would always be empty. Label the UI control "Added" and
record this decision in `NOTES.md`.

Validate that `from`/`to` are real calendar dates, not just regex matches.
`2026-02-31` must become `BAD_REQUEST`, not roll over to March. If
`from > to`, return zero rows; do not throw.

### 5.2 Sorting

Supported sorts and tiebreaker (always `id` in the same direction):

| `sort` | Expression | Notes |
|---|---|---|
| `created_at` | `jobs.created_at` | default; default `dir=desc` |
| `posted_date` | `jobs.posted_date` | `NULLS LAST` in both directions |
| `company` | `lower(jobs.company)` | case-insensitive |
| `title` | `lower(jobs.title)` | case-insensitive |
| `status` | `jobs.status` | Postgres enum order: new, saved, applied, screening, interview, offer, rejected |

`dir` defaults to `desc`. The order-by expressions come from a fixed map; never
interpolate `input.sort`/`input.dir` into SQL. Always add the `id` tiebreaker so
pages cannot overlap or skip rows.

`posted_date` is `NULL` for every worker-created row. The API still supports the
sort (the contract requires it); the UI may omit the column. Do not invent
posting dates.

### 5.3 Keyset cursor

- Cursor is an opaque `base64url(JSON)` string, max 500 chars:
  `{ v: 1, sort, dir, value, id }`.
- `value` is the exact sort value: timestamp string for `created_at`, date
  string or `null` for `posted_date`, lowercased string for `company`/`title`,
  enum string for `status`. `id` is a UUID.
- Validate the decoded payload with zod, including the value shape per sort.
  Reject invalid base64/JSON/schema, a non-UUID `id`, or a cursor whose
  `sort`/`dir` does not match the request with `TRPCError` `BAD_REQUEST`.
- **Timestamp precision:** do not build the `created_at` cursor from a JS
  `Date`; it truncates Postgres microseconds and can duplicate/skip rows.
  Select a separate cursor value with
  `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
  and compare with `created_at > $value::timestamptz`.
- Predicate for non-null sort values:
  - `asc`: `(col > value) OR (col = value AND id > cursorId)`
  - `desc`: `(col < value) OR (col = value AND id < cursorId)`
- For `posted_date` with `NULLS LAST`:
  - cursor value non-null, `asc`: `(posted_date > value) OR (posted_date = value AND id > cursorId) OR posted_date IS NULL`
  - cursor value non-null, `desc`: `(posted_date < value) OR (posted_date = value AND id < cursorId) OR posted_date IS NULL`
  - cursor value `null`: only `posted_date IS NULL AND id >/< cursorId`.
- Fetch `limit + 1` rows. Return the first `limit`; if the extra row exists,
  `nextCursor` is the last returned row's cursor, otherwise `null`.
- `limit` defaults to 50, allowed 1–100.

### 5.4 `jobs.list` output

Map every row explicitly to `jobListOutputSchema`:

- `id`, `title`, `company`, `location`, `link`, `source`, `status` as stored.
- `postedDate`: `YYYY-MM-DD` or `null`.
- `appliedAt`, `createdAt`: ISO-8601 strings or `null`; convert `Date` values
  explicitly, never rely on JSON serialization.
- `nextCursor`: `string | null`.

Use one `.select()` with the cursor expression; do not issue a second query per
row.

### 5.5 `jobs.stats`

- One grouped query: `SELECT status, count(*) FROM jobs GROUP BY status`.
- Return `{ total, byStatus }` with **all seven** statuses present, zero-filled.
- `total` is the sum; no filters (the contract input is `{}`).
- Stats are global. The UI must not imply the counts are filtered.

### 5.6 `jobs.exportCsv`

- Input is `jobFiltersSchema` (no `limit`/`cursor`/`sort`). Reuse the **same**
  `where` builder as `jobs.list` so the row set matches the filtered table.
- Stable order: `created_at DESC, id DESC`.
- Fetch at most 5,001 rows. If 5,001 are returned, throw `TRPCError`
  `BAD_REQUEST`: export is limited to 5,000 rows; narrow the filters.
- Header exactly:
  `Title,Company,Location,Link,Source,Status,Posted date,Applied at,Created at`
- One row per job. `NULL`/empty values become empty fields. `Link` is the
  stored normalized URL, unchanged.
- RFC 4180: quote a field if it contains `,`, `"`, `\r` or `\n`; double inner
  quotes. Use CRLF (`\r\n`) line endings and a trailing CRLF.
- Filename: `jobs-YYYY-MM-DD.csv`, UTC date.
- Pure helpers `escapeCsvField` and `jobsToCsv` must be unit-tested.
- Do not export `notes`, `apply_email`, `email_id`, `dedupe_key` or `id`.
- The mutation returns `{ filename, csv }`; the browser creates the download.

### 5.7 URL state

Use `URLSearchParams` with these names:

| Param | Format |
|---|---|
| `q` | single string, trimmed |
| `status` | repeated, e.g. `status=applied&status=offer` |
| `source` | repeated |
| `company` | repeated |
| `from`, `to` | single `YYYY-MM-DD` |
| `sort` | single enum |
| `dir` | single `asc`/`desc` |
| `limit` | single integer |
| `cursor` | single opaque string |

Rules:

- `parseJobListSearchParams(searchParams)` returns a valid
  `jobListInput`-shaped object. Invalid values are dropped, not thrown, so a
  stale/shared URL never crashes the page. Deduplicate arrays, drop empty
  values, trim `q`/`company`, clamp/ignore invalid `limit`.
- `serializeJobListSearchParams(input)` emits repeated params for arrays and
  omits defaults (`sort=created_at`, `dir=desc`, `limit=50`) and empty values.
  Key order is stable so the same state produces the same URL.
- All state lives in the URL. Reload and share must reproduce the same query,
  including the current `cursor`.
- Changing any filter, sort, direction or limit clears `cursor`.
- The previous-page stack is component state only; after a reload "Previous"
  may be disabled. That is acceptable and must be noted in `NOTES.md`.
- Use `router.replace(url, { scroll: false })`, not `push`, for filter changes.

### 5.8 UI

- `/` is a server component that renders
  `<Suspense fallback={...}><JobsView /></Suspense>`. `JobsView` is a client
  component using `useSearchParams`, `useRouter` and `usePathname`. The
  Suspense boundary is required for `next build`.
- Queries: `trpc.jobs.list.useQuery(input, { placeholderData: keepPreviousData })`
  and `trpc.jobs.stats.useQuery()`. Import `keepPreviousData` from
  `@tanstack/react-query`.
- Do not call `getDb()` in a server component or at module top level. The build
  must not need a database.
- Search debounce: 300 ms; sync the input from `input.q` so back/forward works;
  compare before updating to avoid loops.
- Filter bar: search, seven status chips, known source chips from `JOB_SOURCES`,
  one company exact-match input (Enter/blur; send `[value]`), `from`/`to` date
  inputs, clear-all. Use labels, `aria-pressed`, and a visible focus style.
- Table columns: Title, Company, Location, Source, Status, Link, Added. Title
  links to `/jobs/[id]` (the detail page is still a task-6 placeholder). Link
  uses `href={job.link}` with `target="_blank"` and
  `rel="noreferrer noopener"`; show the stored URL (truncated with `title`),
  never a reconstructed one.
- Sortable headers: Title, Company, Status, Added. Set `aria-sort`; clicking a
  new column uses `asc` except Added, which uses `desc`. Clicking the active
  column toggles direction.
- `JobStatusBadge`: all seven statuses, text plus a static Tailwind class map
  (no dynamic class construction). Display the raw lowercase status with CSS
  `capitalize`; do not invent new labels. Include dark-mode classes.
- Dates: deterministic formatter with an explicit locale and `timeZone: "UTC"`.
  Render `postedDate` (`YYYY-MM-DD`) without a timezone shift.
- Pagination: Previous/Next, limit select 25/50/100, "N on this page". Next uses
  `nextCursor`; Previous pops the cursor stack. Disable when unavailable.
- States:
  - loading: skeleton rows (`animate-pulse`), `aria-busy`;
  - fetching next page: keep the old rows and show a subtle "Updating…";
  - empty: distinguish "No jobs yet" (`stats.total === 0`) from "No jobs match
    these filters" (with a clear button);
  - error: generic message plus Retry; for `BAD_REQUEST` with a cursor, offer
    "Back to first page". Never render raw SQL/DB messages.
  - stats failure must not hide the table.
- Export button: call `trpc.jobs.exportCsv.useMutation` with the current
  filters only (no cursor/sort/limit), create a `Blob` with
  `text/csv;charset=utf-8`, append a temporary `<a download>`, click, remove,
  and revoke the object URL after a tick. Disable while pending; show a generic
  error, or the 5,000-row hint for `BAD_REQUEST`.
- Keep the existing layout/nav and Tailwind style. No new UI library, no icons
  package, no component framework.

---

## 6. Numbered implementation steps

1. **Read and confirm.** Read the files in §3 plus `contracts.ts`, `schema.ts`,
   `client.ts`, `page.tsx`, `providers.tsx`, `package.json` and
   `docker-compose.yml`. Confirm the schema has `created_at`, `posted_date`,
   `status`, `source`, `company`, `title`, `location`, `link` and both unique
   indexes. Do not change them.

2. **Add Vitest (container only).**
   ```powershell
   docker run --rm -v "${PWD}/web:/app" -w /app node:22-alpine npm install --package-lock-only --save-dev vitest
   ```
   Let npm resolve the version; do not hand-pin. Add
   `"test": "vitest run"` to `web/package.json`. Create
   `web/vitest.config.ts` with `environment: "node"`, `include:
   ["src/**/*.test.ts"]` and an `@` alias to `./src`. Record the resolved
   version in `NOTES.md`.

3. **Implement `filters.ts`.**
   - `parseDateOnly(value)` → UTC `Date`, rejecting impossible dates.
   - `buildJobsWhere(filters)` → `SQL | undefined`, using Drizzle `and`, `or`,
     `inArray`, `gte`, `lt`, `sql` and bound parameters only.
   - `q`: literal case-insensitive substring over title/company/location.
   - `status`/`source`: `inArray`; empty arrays mean no filter.
   - `company`: `lower(company)` against lowercased trimmed values.
   - `from`: `created_at >= UTC midnight`; `to`: `created_at < UTC midnight of
     to + 1 day`.
   - No string concatenation of user values into SQL.

4. **Implement `cursor.ts`.**
   - Zod schema for the payload; base64url encode/decode; `BAD_REQUEST` on any
     failure or sort/dir mismatch.
   - `cursorFromRow(row, sort, dir)` uses the selected cursor value and `id`.
   - `keysetPredicate(sort, dir, cursor)` implements §5.3, including
     `NULLS LAST` for `posted_date`.
   - Keep this module pure; it must not import `getDb`.

5. **Implement `csv.ts`.**
   - `CSV_HEADER`, `escapeCsvField(value)`, `jobsToCsv(rows)`,
     `csvFilename(date)`.
   - CRLF, RFC 4180 quoting, `null` → empty, stored link unchanged.

6. **Implement `queries.ts`.**
   - `listJobs(input)`:
     - select the mapped columns plus the microsecond cursor expression;
     - apply `buildJobsWhere`, `keysetPredicate`, the fixed order-by map and
       `limit + 1`;
     - map rows to ISO strings; return `{ items, nextCursor }`.
   - `getJobStats()`: grouped count, zero-fill all statuses, sum total.
   - `exportJobsCsv(filters)`: same where builder, `created_at DESC, id DESC`,
     `limit(5001)`, guard, `jobsToCsv`.
   - Use `getDb()` inside the functions, not at module load.
   - Do not add transactions; these are read-only.

7. **Implement the router.**
   - Replace the `list`, `stats` and `exportCsv` stubs with calls to
     `queries.ts`.
   - Keep the existing input/output schemas and the mutation type of
     `exportCsv`.
   - Leave `byId`, `create`, `update`, `updateStatus` and `delete` as
     `NOT_IMPLEMENTED`.
   - Pass `TRPCError` through; map unknown errors to `INTERNAL_SERVER_ERROR`
     with a generic message. Log only the error class/name, never a connection
     string or SQL text.

8. **Implement `job-list-params.ts`.**
   - `parseJobListSearchParams(searchParams)` and
     `serializeJobListSearchParams(input)` per §5.7.
   - No React/Next imports; accept `URLSearchParams` (the Next
     `ReadonlyURLSearchParams` is structurally compatible).
   - Defaults: `sort=created_at`, `dir=desc`, `limit=50`; omit them from the
     serialized URL.
   - Invalid values are dropped. Keep valid `cursor` untouched.

9. **Build the UI.**
   - `JobStatusBadge.tsx`: static status → classes map, dark variants.
   - `FilterBar.tsx`: controls from §5.8; debounce search 300 ms; company
     applies on Enter/blur; date validation hint when `from > to`.
   - `JobsTable.tsx`: columns, sortable headers, `aria-sort`, status badge,
     external link, row title link, responsive `overflow-x-auto`, empty and
     loading/error rendering as props.
   - `Pagination.tsx`: Previous/Next, limit select, page count.
   - `JobsView.tsx`: URL state, queries, cursor stack, export mutation,
     loading/empty/error states. `router.replace` with `scroll: false`.
   - `page.tsx`: server component with a Suspense skeleton around `JobsView`.
   - Use only existing dependencies (`react`, `next`, `@tanstack/react-query`,
     `@trpc/*`, `zod`, Tailwind). Do not add icons or UI libraries.
   - Do not use `any`; handle `noUncheckedIndexedAccess` (array access can be
     `undefined`).

10. **Write the pure-helper tests.**
    - `web/src/server/jobs/cursor.test.ts`: round-trip for every sort; null
      `posted_date`; invalid base64/JSON/schema; sort/dir mismatch; UUID check.
    - `web/src/server/jobs/csv.test.ts`: commas, quotes, CR/LF, null, empty,
      header, CRLF, filename, link unchanged.
    - `web/src/lib/job-list-params.test.ts`: defaults, repeated params,
      invalid values dropped, dedupe, stable serialization, round-trip,
      cursor preservation.
    - Do not add React component tests, Jest, Playwright or Testing Library.

11. **Write the temporary integration check.**
    - `web/scripts/seed-task5.sql`: the seven rows in §7.1 with a
      `__PREFIX__` placeholder in `dedupe_key` and unique links.
    - `web/scripts/verify-task5.mjs`: Node 22 `fetch` + `node:assert/strict`;
      calls `jobs.list`, `jobs.stats`, `jobs.exportCsv` over the tRPC HTTP API
      and asserts §7.2. Read `BASE_URL` and `PREFIX` from env; print only
      pass/fail counts and short labels. Do not print `.env` values.
    - Run it in a container on the compose network; see §7.3.
    - Delete both temporary files before the final report. Do not commit them.

12. **Update `NOTES.md`.**
    - Mark task 5 `[x]`; set current status to "Tasks 1–5 complete" and next
      action to task 6.
    - Add a "Session notes — task 5" section with files touched, decisions
      (date range on `created_at`, cursor precision, CSV in task 5, stats
      global, posted_date unused, previous-page stack ephemeral, company filter
      single-value), verification table and any deviations.
    - Under task 7, note that `exportCsv` is already implemented and only
      scheduling + re-verification remain.
    - Do not commit.

13. **Report** using §8 and end with `STOP`.

---

## 7. Tests to run

### 7.1 Seed dataset (fake rows only)

Create `web/scripts/seed-task5.sql` with the seven rows below. Replace
`__PREFIX__` with a per-run `task5-<uuid>` string in `dedupe_key`. Use the exact
links (they are already normalized); row 5 has no link. Leave `email_id`,
`apply_email` and `notes` `NULL`.

| # | title | company | location | link | source | status | posted_date | created_at |
|---|---|---|---|---|---|---|---|---|
| 1 | Backend Engineer | `Acme, Inc. "North"` | Remote | `https://www.linkedin.com/jobs/view/1001` | linkedin | applied | NULL | `2026-11-20T10:00:00Z` |
| 2 | Frontend Engineer | Beta Labs | Berlin | `https://www.indeed.com/viewjob?jk=abc123` | indeed | new | NULL | `2026-11-21T10:00:00Z` |
| 3 | Data Engineer | Gamma | Remote | `https://example.com/jobs/3` | other | interview | `2026-11-10` | `2026-11-22T10:00:00Z` |
| 4 | Platform Engineer | `Acme, Inc. "North"` | Bengaluru | `https://example.com/jobs/4` | linkedin | rejected | NULL | `2026-11-23T10:00:00Z` |
| 5 | QA Engineer | Delta | NULL | NULL | recruiter | saved | NULL | `2026-11-24T10:00:00Z` |
| 6 | Engineering Manager | `Acme, Inc. "North"` | Remote | `https://example.com/jobs/6` | other | offer | `2026-11-15` | `2026-11-25T10:00:00Z` |
| 7 | Screening Specialist | Epsilon | Remote | `https://example.com/jobs/7` | glassdoor | screening | NULL | `2026-11-26T10:00:00Z` |

`dedupe_key` is `__PREFIX__-1` … `__PREFIX__-7`. Rows 3 and 6 set
`posted_date` only to exercise the `posted_date` sort; production worker rows
keep it `NULL` (SPEC decision 27). Do not insert `status_history` or
`processed_emails` rows.

### 7.2 Expected assertions

`jobs.stats`:

- `total === 7`.
- `byStatus` has exactly all seven keys, each equal to 1.

`jobs.list`:

| Input | Expected |
|---|---|
| no filters, default sort | ids for rows 7,6,5,4,3,2,1 in that order |
| `q=remote` | 4 rows: 1,3,6,7 |
| `q=acme` | 3 rows: 1,4,6 |
| `company=["acme, inc. \"north\""]` | 3 rows: 1,4,6 |
| `status=["applied"]` | row 1 |
| `status=["applied","offer"]` | rows 1,6 |
| `source=["linkedin","indeed"]` | rows 1,2,4 |
| `q=remote&status=["offer"]` | row 6 |
| `from=2026-11-21&to=2026-11-23` | rows 2,3,4 |
| `from=2026-11-23&to=2026-11-23` | row 4 (inclusive `to`) |
| `from=2026-11-25&to=2026-11-21` | 0 rows, no error |
| `sort=title&dir=asc` | rows 1,3,6,2,4,5,7 |
| `sort=status&dir=asc` | rows 2,5,1,7,3,6,4 |
| `sort=posted_date&dir=asc` | rows 3,6 first; the other five (nulls) last |
| `sort=posted_date&dir=desc` | rows 6,3 first; the other five last |
| `limit=2` on default sort | page 1: 7,6; page 2: 5,4; page 3: 3,2; page 4: 1; `nextCursor` null only after page 4 |
| invalid cursor | HTTP 400 / `BAD_REQUEST` |
| `limit=0` or `limit=101` | HTTP 400 / `BAD_REQUEST` |
| `from=2026-02-31` | HTTP 400 / `BAD_REQUEST` |

Pagination check: follow `nextCursor` from `limit=2` until `null`; assert seven
unique ids, no duplicates and no missing row.

`jobs.exportCsv`:

- no filters: header + seven data rows; row 5 has an empty `Link`; no
  `utm_`/`trk` anywhere; no duplicate links.
- `q=Acme`: header + three data rows; the company field is
  `"Acme, Inc. ""North"""`; the CSV contains no `utm_`/`trk`.
- `from=2026-11-21&to=2026-11-23`: header + three data rows.
- CRLF line endings and a trailing CRLF; filename matches
  `jobs-<UTC run date>.csv` (for example `jobs-2026-11-28.csv` today).
- The export is not paginated; it returns all matching rows.

Dedupe check: do not insert two rows with the same link; the DB unique index
rejects it. Seed one normalized LinkedIn link (row 1) and assert it appears
once in the list and export. Task 4's link tests already cover tracking-variant
collapse; do not reimplement dedupe or URL normalization in the web app.

Do not test the 5,000-row guard by inserting 5,001 rows. Code-review it.

### 7.3 Commands (PowerShell, one at a time)

Build the check image (runs `npm ci` and `next build` inside):

```powershell
docker build --target builder -t job-tracker-web-builder ./web
```

Typecheck, lint and unit tests:

```powershell
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm test
```

Re-run the build explicitly after the final edit:

```powershell
docker run --rm job-tracker-web-builder npm run build
```

Build the runtime web image (the `runner` target), then start only the DB,
migration and web:

```powershell
docker compose build web
docker compose up -d db migrate web
```

Check the migrate exit code without printing logs:

```powershell
docker compose ps migrate
```

Wait for the app, then seed. Use a `try/finally` so cleanup always runs:

```powershell
$prefix = "task5-" + [guid]::NewGuid().ToString("N")
try {
  $sql = (Get-Content web/scripts/seed-task5.sql -Raw).Replace("__PREFIX__", $prefix)
  $sql | docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'

  docker run --rm --network job-tracker_internal `
    -e BASE_URL=http://web:3000 -e PREFIX=$prefix `
    -v "${PWD}/web/scripts:/scripts:ro" `
    node:22-alpine node /scripts/verify-task5.mjs
}
finally {
  "DELETE FROM jobs WHERE dedupe_key LIKE '$prefix-%';" |
    docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'
}
```

If `web` is not reachable inside the network, confirm the service is running
with `docker compose ps web`; do not print its environment. If port 3000 is
taken by another project, set `$env:WEB_PORT=3001` before
`docker compose up -d web` and use `http://127.0.0.1:3001` for the browser
check. The smoke script still uses `http://web:3000` inside the network.

Cleanup check: the `finally` delete must remove exactly seven rows; verify with
a count query scoped to the prefix. Do not delete any other rows.

### 7.4 Manual UI checklist

With the seven rows seeded and `web` running, open
`http://127.0.0.1:3000/` (or the `WEB_PORT` URL) and verify:

- the table renders seven rows with all seven status badges;
- typing `Acme` filters to three rows after ~300 ms; the URL has `q=Acme`;
  reloading keeps the filter;
- toggling `applied` and `offer` shows two rows; URL has both `status` values;
- selecting `linkedin` + `indeed` shows three rows;
- the company input with `Acme, Inc. "North"` shows three rows; the URL is
  correctly encoded;
- `from=2026-11-21` / `to=2026-11-23` shows three rows; `from > to` shows a
  hint;
- Title sort toggles asc/desc; Added sort defaults to desc; URL reflects
  `sort`/`dir`;
- limit 2 + Next/Previous walks all four pages and returns to the start; the URL
  cursor changes and reload keeps the current page;
- clearing all filters restores seven rows;
- an invalid `cursor` in the URL shows the generic error + "Back to first
  page";
- `q=zzzz` shows the filtered empty state with a clear button;
- Export CSV with `q=Acme` downloads a file with header + three rows, the
  quoted company, and no `utm_`/`trk`;
- the link column opens the stored URL unchanged and never shows a raw tracking
  URL;
- no email body, subject, sender or `apply_email` appears anywhere.

If no browser is available, state that in the report and rely on the HTTP smoke
test + typecheck/build. Do not claim a manual check you did not perform.

---

## 8. NOTES.md update and report

### 8.1 NOTES.md

Update `NOTES.md` before reporting:

- Mark `### [ ] 5. dashboard: table view + filters` as `[x]`.
- Current status: "Tasks 1–5 complete"; next action: task 6.
- Add `## Session notes — task 5 (dashboard table + filters)` with:
  - files touched;
  - the decisions from §5 (created_at date range, cursor precision, CSV
    implementation, global stats, posted_date unused, ephemeral previous-page
    stack, single-value company filter);
  - a verification table with the exact commands and results;
  - any deviation, skipped check or limitation.
- Under task 7, note that `jobs.exportCsv` is already implemented; task 7 only
  needs scheduling and re-verification.
- Do not commit anything.

### 8.2 Report format

Reply with exactly this shape, short and factual:

```text
Task 5 complete.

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
- DB cleanup: <7 rows deleted / other>

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP

