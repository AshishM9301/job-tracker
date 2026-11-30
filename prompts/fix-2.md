# Fix prompt — review finding: year-zero cursors

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read `REVIEW.md`, `SPEC.md` §9, `NOTES.md` (current status and
task 7), and this prompt first.

`REVIEW.md` has **no BLOCKER** and **one open SHOULD FIX**: year-zero cursors
still reach Postgres. **Task 7 is blocked until this fix passes.** Fix only that
finding. Do not start task 7. Do not fix NOTE items 2–5.

---

## 1. Finding

`REVIEW.md` SHOULD FIX 1:

- `web/src/server/jobs/cursor.ts` `isValidTimestamp` accepts `0000-...`
  because JS `Date` supports year 0.
- `dateValue` also accepts `0000-...` because `parseDateOnly` accepts year 0.
- Postgres has no year zero, so a crafted cursor passes `decodeCursor` and
  fails at `$1::date` / `$1::timestamptz` with a 500 instead of `BAD_REQUEST`.

Current code:

- `isValidTimestamp` extracts `year` but never checks `year < 1`.
- `dateValue` is `.refine(parseDateOnly).nullable()` with no year check.

---

## 2. Scope — files you may edit

Allowed:

- `web/src/server/jobs/cursor.ts`
- `web/src/server/jobs/cursor.test.ts`
- `NOTES.md`

Do **not** edit anything else. In particular: no `filters.ts`, contracts,
router, queries, schema, migrations, package manifests, worker, compose,
Dockerfile, `.env` or `secrets/`. No new dependencies. No commits.

If the fix appears to need another file, stop and report instead of editing it.

---

## 3. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- Container-only. This is a web-only fix, so run every check in the existing
  `job-tracker-web-builder` image. The Python `worker` container has no Node
  toolchain; do not start it. Do not run host `npm`, `npx`, `node`, `tsc`,
  `vitest`, `psql` or Python.
- Never print, `Get-Content`, `cat` or echo `.env`. Never read or write
  `secrets/`. Never run `docker compose config` or `docker compose exec db env`.
  If a command prints a connection string or password, do not paste it into
  `NOTES.md` or the report.
- No database or web server is needed for this fix. Do not run
  `docker compose down -v`.

---

## 4. Numbered steps

1. **Read** `web/src/server/jobs/cursor.ts` and
   `web/src/server/jobs/cursor.test.ts`. Confirm the finding in the current
   code, not just the review.

2. **Reject year zero in timestamps.** In `isValidTimestamp`, after extracting
   `year`, add:

   ```ts
   if (year < 1) return false;
   ```

   Keep the existing calendar/time checks and the `Date` round-trip check.

3. **Reject year zero in dates.** In `dateValue`, after `.nullable()`, add a
   refine that accepts `null` or a four-digit year >= 1:

   ```ts
   const dateValue = z
     .string()
     .refine((value) => parseDateOnly(value) !== null, "Invalid date")
     .nullable()
     .refine(
       (value) => value === null || Number(value.slice(0, 4)) >= 1,
       "Invalid date",
     );
   ```

   Keep the existing `parseDateOnly` check. Do not edit `filters.ts`.

4. **Add regression tests** to `cursor.test.ts`:
   - `0000-01-01T00:00:00.000000Z` and
     `0000-12-31T23:59:59.999999Z` for `created_at` → `BAD_REQUEST` via
     `decodeCursor`.
   - `0000-01-01` and `0000-12-31` for `posted_date` → `BAD_REQUEST` via
     `decodeCursor`.
   - Assert `encodeCursor` also rejects the same year-zero payloads.
   - Positive boundary: `0001-01-01T00:00:00.000000Z` and `0001-01-01` must
     round-trip through `encodeCursor`/`decodeCursor`, so the fix is not
     over-strict.
   - Keep the existing impossible-date, mixed-case and leap-day tests passing.

   The existing helpers `rawCursor`, `expectBad`, `payloadFor`, `encodeCursor`
   and `decodeCursor` are already in the file; reuse them. Do not add a new
   test dependency.

5. **Run the checks** in §5. Fix any failure. Do not skip lint or build.

6. **Update `NOTES.md`** per §6, then report and end with `STOP`.

---

## 5. Tests to run

Build the check image after editing, then run every check:

```powershell
docker build --target builder -t job-tracker-web-builder ./web
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run build
```

All must pass. The suite had 73 passing tests before this fix; the new cases
must pass and none of the existing cases may regress.

No manual browser or DB check is needed: this is pure cursor validation. Do not
claim one.

---

## 6. NOTES.md

Add a short `## Review fix — year-zero cursors` section (or append to the
existing review-fixes section) with:

- the change: `year < 1` rejected in `isValidTimestamp`, and the
  `posted_date` value refine accepting only null or year >= 1;
- the regression tests added, including the year-one boundary;
- a verification table with the exact commands and results;
- a note that task 7 remains blocked until this fix passes, and becomes the
  next task after a green run.

Do not mark task 7 checked. Keep tasks 1–6 complete. Do not commit anything.

---

## 7. Report format

Reply with exactly this shape, short and factual:

```text
Review fix complete.

Fixed:
- Year-zero cursors rejected before SQL.

Files:
- web/src/server/jobs/cursor.ts
- web/src/server/jobs/cursor.test.ts
- NOTES.md

Verification:
- typecheck: <pass/fail>
- lint: <pass/fail>
- unit tests: <N passed>
- build: <pass/fail>

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data or long logs.

STOP
