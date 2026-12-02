# NOTES — build log and plan

## Current status

**Tasks 1–9 complete. Fix 4 (worker commits), fix 5 (HTML links preserved) and fix 6
(verified links + resolver + source-email fallback) applied; fix 7 applied to the
fix-6 tree and both committed in `69ec0b6`.** The stack builds and runs:
`db` is healthy, `migrate` applies
the initial migration and exits 0, `web` serves the working `/` jobs table, the
kanban `/board` and `/jobs/[id]` detail page, and `/emails` with the optional
manual-sync panel. `jobs.list`, `jobs.stats`, `jobs.exportCsv`, `jobs.byId`,
`jobs.update` and `jobs.updateStatus` are implemented over real Postgres data;
status changes append exactly one history row and set `applied_at` on the first
`applied` transition. The extractor, Gmail client, cheap filter, link normalization,
worker pipeline and scheduler are implemented and covered by offline and opt-in DB
tests. The task 8 security review is complete and every check is green. Task 9 adds
the optional Redis queue, the "Sync now" action, a bounded-retry consumer and run
status in the UI; all worker/web/compose checks are green. Fix 4 opens the worker's
Postgres connection with `autocommit=True`, so `transaction()` issues a real
`BEGIN`/`COMMIT` and every synced email persists in one explicit transaction that the
web app can see. Fix 5 keeps `http(s)` `<a href>` targets from HTML mail in the body
handed to the extractor, so HTML-only alerts (notably Naukri) can produce real links.
Fix 6 adds a deterministic URL policy, an index-only local-Ollama resolver for links
the extractor missed, and a "View source email" fallback on the job detail page when a
job has no link. Fix 7 corrects the resolver's position-to-index mapping, rejects legacy
numeric hosts and removes the remaining SPEC drift. Fix 6 + fix 7 are committed in
`69ec0b6`; `REVIEW.md` has no BLOCKER and no open SHOULD FIX for them.

Task 10 (opt-in Gmail drafts) is **implemented and verified offline**: separate
compose scope/token, server-built preview, one draft per job stored in `jobs.draft_id`,
and no send path. Its checkbox stays unchecked because the live draft must be created
and reviewed by the owner. Live read-only Gmail access is still pending owner action,
and the live draft verification is blocked until jobs actually persist (fix 4).

Task 11 (source email in the row, received date, automatic status) is applied in
this session: the jobs table and detail page link the source email, show when Gmail
received it, and a consistent status email advances one matching job forward-only.
Sync is cheaper (one batched ledger query per page, no `updated_at` write on a
no-op fill). Migration `0001` is generated but **not applied**; the owner applies it
with `docker compose up -d --build`. Task 10's checkbox stays unchecked pending the
owner's live draft verification.

Fix 8 rewrites task 11's one SHOULD FIX opt-in DB test so each scenario has its
own title and the ambiguity case matches the company exactly. Fix 9 repairs the
two production BLOCKERs that blocked that test (`KeyError: 'company'` and
`IndeterminateDatatype` in the link-conflict CASE): the targeted DB tests now pass
and task 11's SHOULD FIX is resolved pending owner re-review. The full opt-in DB
suite is **blocked on owner migration** — the current database lacks `0001`
(`processed_emails.received_at` missing), and no other failure remains. Nothing
was migrated; see the Release gate section below before changing `db.py` again.

Next action: **owner action** — rebuild and restart the stack with
`docker compose up -d --build` (the `migrate` service applies `0001` before
web/worker), then run one sync; jobs then appear on `/`.
After that, run `python scripts/gmail_compose_auth.py`, opt in with
`docker compose -f docker-compose.yml -f docker-compose.drafts.yml up -d web`, create a
draft on a job detail page, and verify it appears exactly once in Gmail before sending
manually. No automated send exists or is planned.

---

## Session notes — fix 9 (task-11 review BLOCKERs)

**BLOCKER 1 — missing SELECT column.** In `apply_email_status` step 3 the
normalized-company branch selected only `id, status`, but the comprehension read
`candidate["company"]`. Every normalized-company match raised `KeyError:
'company'`, escaped the per-job savepoint, rolled the email back and aborted the
batch. That is the acceptance path (`Wafer Technologies` vs `Wafer Technologies
Pvt Ltd`), so automatic status was broken and the fix-8 DB test could not reach
any of its assertions.

**BLOCKER 2 — untyped CASE parameters.** `_UPDATE_BY_LINK_SQL`'s `updated_at`
CASE compared three bare `%s` values with `IS NOT NULL`; Postgres cannot infer a
type for a parameter used only that way, so the link-conflict fallback raised
`IndeterminateDatatype: could not determine data type of parameter $4` and
aborted the email, breaking the "link conflict never fails the email" rule. The
`COALESCE` and `WHERE link` placeholders already inferred their types and were
not the defect.

**Fixes.** Added `company` to the step-3 SELECT so it matches what the
comprehension reads, and cast the three CASE parameters to `%s::text`. The call
site still passes seven values in the same order. Matching order, dedupe/exact/
normalized branches, `LIMIT 50`, `FOR UPDATE`, the ambiguity no-op, forward-only
transitions, the `auto:` note, `applied_at`, `updated_at` semantics and the
link-conflict "never fail the email" rule are all unchanged. This resolves both
BLOCKERs and both SHOULD FIX items (SHOULD FIX 1 by verification, SHOULD FIX 2 by
the release gate below); no test-side correction was needed.

**Files edited.** `worker/src/worker/db.py` (only the two fixes), `NOTES.md`.
Unchanged: `worker/tests/test_db.py` (the fix-8 test is kept exactly as written),
every other test and all other `worker/src/worker/**` files, `SPEC.md`,
`REVIEW.md`, `prompts/**`, the drafts feature (task 10), `web/**`,
`web/drizzle/**`, compose files, Dockerfiles, `.dockerignore` files, manifests
and secrets. The uncommitted fix-8 tree was not staged, reverted or rewritten.

**Commands and exact results.**

| Command | Result |
|---|---|
| `git status`; `git --no-pager log --oneline -10` | `M NOTES.md`, `M REVIEW.md`, `M worker/tests/test_db.py`, `?? prompts/fix-8.md`, `?? prompts/fix-9.md`; HEAD `513007c` |
| Before fix: targeted opt-in DB command (`-k "wafer_confirmation or status_transitions_are_forward_only or status_confirmation_with_no_match or forced_link_conflict_updates_existing_row"`) | `3 failed, 1 passed, 384 deselected` — 2 × `KeyError: 'company'` (Wafer, fix-8 transitions test), 1 × `IndeterminateDatatype` (link conflict), 1 passed (no-match insert) |
| `docker build -t job-tracker-worker ./worker` | pass |
| After fix: same targeted opt-in DB command | **4 passed, 384 deselected** (the fix-8 test now reaches and passes its assertions) |
| Full DB suite after fix | **Blocked**: `11 failed, 8 passed, 369 deselected` — every failure is `UndefinedColumn: column "received_at" of relation "processed_emails" does not exist`; no `KeyError` or `IndeterminateDatatype` remains. Migration not applied. |
| `docker run --rm job-tracker-worker pytest` | **369 passed, 19 skipped** (unchanged baseline) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | `All checks passed!` |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | `39 files already formatted` |

**Release gate.** Any change to `worker/src/worker/db.py` must be verified before
commit with:

```powershell
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q
```

The default offline suite skips every DB case, so it cannot catch a missing
SELECT column or an untyped parameter — this review found both only under
`RUN_DB_TESTS=1`. The gate is currently **blocked on owner migration**: `0001`
is not applied in the local DB, so the full suite still reports 11
`UndefinedColumn` failures. Do not migrate in a verification session.

No `.env` or `secrets/` value was read or printed; no live Gmail or Ollama call
ran, no worker/queue-worker service was started normally, no URL was fetched, no
migration was applied and no DDL was issued. The opt-in runs wrote and cleaned up
only rows with the fixture's `task4-<uuid>-` prefix; no other row was written or
deleted. Nothing was committed or staged.

**Owner action.** Re-review these fixes and the fix-8 test; then run
`docker compose up -d --build` so `0001` is applied before re-running the full
opt-in DB suite (expected all green). Task 10's checkbox stays unchecked for
the owner's live draft verification.

---

## Session notes — fix 8 (task-11 review SHOULD FIX)

**Finding.** `REVIEW.md` (task 11) has no BLOCKER and one SHOULD FIX:
`test_status_transitions_are_forward_only_and_ambiguity_is_ignored` seeded the
`interview` and `applied` rows with the same default `Data Analyst` /
`Wafer Technologies Pvt Ltd`, so the later `applied → rejected` call could match
both rows by normalized company and return `[]`, making `assert len(results) == 1`
fail under `RUN_DB_TESTS=1`. The final "two exact matches" scenario was muddied
by the same shared title. This session fixes only that test.

**Fix (test-only).** Each scenario now owns its title: `Interview Role` for the
no-op (`_confirmation(signal="applied", title="Interview Role")`, seeded company
still `Wafer Technologies Pvt Ltd` so the normalized-company path is exercised),
`Applied Role` for `applied → rejected` (`rejection`, title `Applied Role`), and
two `Ambiguous Role` rows seeded with the exact confirmation company
`Wafer Technologies` for the ambiguity case (step 2 now sees exactly two exact
company/title matches). Assertions are unchanged in strength: `[]` and status
`interview`, one result with `job_id == applied_id` and status `rejected`, and
`[]` with both ambiguous rows still `new`. Helper signatures were not changed.

**Files edited.** `worker/tests/test_db.py` (only that one test), `NOTES.md`.
Unchanged: production code (`worker/src/worker/**`, including `db.py`, `status.py`
and `pipeline.py`), matching order, transition rules, `auto:` note, `applied_at`,
all other tests, `SPEC.md`, `REVIEW.md`, `prompts/**`, `web/**`, compose files,
manifests, dockerfiles and the task-10 drafts feature.

**Out-of-scope defects surfaced by the opt-in run.** (1) `db.py::apply_email_status`
step 3 selects only `id, status` but reads `candidate["company"]`, so every
normalized-company match raises `KeyError: 'company'` before the described
ambiguity assertion can be reached — this was the actual before-fix failure.
(2) `_UPDATE_BY_LINK_SQL`'s new `updated_at` CASE uses untyped `%s` parameters in
bare comparisons, so the link-conflict fallback raises `IndeterminateDatatype:
could not determine data type of parameter $4`. Both need a separate authorized
session; this fix-8 scope forbids production edits.

**Commands and exact results.**

| Command | Result |
|---|---|
| `git status`; `git --no-pager log --oneline -10` | only `?? prompts/fix-8.md`; HEAD `513007c` |
| Before fix: `docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q -k status_transitions_are_forward_only_and_ambiguity_is_ignored` | `1 failed, 387 deselected` — `KeyError: 'company'` at `db.py:314` (not the review's `assert len(results) == 1`) |
| `docker build -t job-tracker-worker ./worker` | pass (test image rebuilt after the edit) |
| After fix: same targeted DB command | `1 failed, 387 deselected` — same `KeyError: 'company'`, before any status assertion |
| `docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q` | **Blocked**: `14 failed, 5 passed, 369 deselected` — 10 × `UndefinedColumn: column "received_at" of relation "processed_emails" does not exist` (`0001` not applied), 2 × `IndeterminateDatatype` (link-conflict CASE), 2 × `KeyError: 'company'` (normalized match, including this test) |
| `docker run --rm job-tracker-worker pytest` | **369 passed, 19 skipped** (unchanged baseline; DB cases skipped) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | `All checks passed!` |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | `39 files already formatted` |

No `.env` or `secrets/` value was read or printed; no live Gmail or Ollama call
ran, no worker/queue-worker service was started normally, no URL was fetched, no
migration was applied and no DDL was issued. The opt-in runs wrote and cleaned up
only rows with the fixture's `task4-<uuid>-` prefix; no other row was written or
deleted. Nothing was committed or staged.

**Owner action.** Re-review the test-only fix; run `docker compose up -d --build`
so `0001` is applied before re-running the opt-in DB suite. Then decide whether
to authorize a separate production fix for the `KeyError: 'company'` and
`IndeterminateDatatype` defects above — the targeted test cannot pass until the
first of those is fixed, and that change is outside this session's scope.

---

## Session notes — task 11 (source email, received date, auto status)

**Owner's four requests.** (1) Show the source email link in the jobs table row,
not only on the detail page; (2) store and show when Gmail actually received the
mail, separate from "Added" (worker insert) and "Updated"; (3) when a thank-you /
application-confirmation email arrives, move the matching job from `new` to
`applied` automatically (and handle interview/rejection/offer too), while manual
status changes still win; (4) make sync cheaper and more accurate without
risking Gmail API problems. The first three are implemented here. For the fourth
this session takes only the safe cost fixes; a Gmail history cursor is
deliberately **not** added.

**Accepted non-goals.** No URL fetching, crawling, DNS lookup or reputation
service (unchanged from fix 6). No live Gmail, Ollama or database calls: no
`worker`/`queue-worker` compose service, no real batch, no auth helper. No
migration applied — `0001` is generated, reviewed and left in the tree; the
owner applies it with `docker compose up -d --build` (`migrate` runs before
web/worker). No schema change to `jobs` or `status_history`; only
`processed_emails.received_at`. No change to extraction rules 1–9, the link
resolver, the URL policy, dedupe keys, the filter, retries, the lookback window,
the queue or the drafts feature (task 10 untouched). No new dependency; no host
Python or Node/npm.

**`status_signal` contract.** `Extraction.status_signal` is required and nullable
(`Literal["applied","screening","interview","offer","rejected"] | None`); rule 10
tells the model to use `applied` only for a confirmation that an application was
received/submitted, `screening` for under-review/shortlisted, `interview` for an
invitation, `offer` for an offer, `rejected` for a rejection, and `null` for
alerts, outreach, newsletters and anything not explicit. `eval.py` now checks
the field too. `effective_status_signal` honours it only for
`application_update` → `applied`/`screening`/`offer`, `interview_invite` →
`interview`, `rejection` → `rejected`; everything else (including recruiter
outreach, which is never an offer) falls back to the normal upsert.

**Forward-only transitions (`status.py`).** `applied` accepts `new`/`saved`;
`screening` also accepts `applied`; `interview` also accepts `screening`;
`offer` also accepts `interview`; `rejected` accepts every earlier state and is
terminal. Same-state is a no-op; `interview`/`offer` are never downgraded to
`applied`; manual changes keep priority. Every automatic change appends one
`status_history` row with `note = "auto: <email_type> <email_id>"` and sets
`applied_at` only on the first transition into `applied` (`COALESCE`, so an
earlier value is preserved). A job created directly by a status email records
its initial status (e.g. `applied`) in that first history row — no synthetic
`new` row.

**Matching order and ambiguity.** Dedupe key (`normalize_link`) → exact
`lower(company)`/`lower(title)` → candidates with the same lowercased title
(limit 50) whose `normalize_company` matches the extracted company. `normalize_company`
casefolds, collapses whitespace, drops punctuation and strips only trailing
legal suffixes (`pvt ltd`, `private limited`, `ltd`, `limited`, `llc`, `inc`,
`corp`, `corporation`); it does **not** strip `technologies`/`solutions`.
`normalize_title` keeps `+`/`#` for C++/C#. Two exact matches or several
normalized matches are ambiguous → the job is skipped (no insert, no change).
A `jobs_link_unique` violation rolls back to a savepoint, adopts the row owning
that link and applies the same transition; it never fails the email.

**Wafer Technologies acceptance case.** Seed `title="Data Analyst"`,
`company="Wafer Technologies Pvt Ltd"`, `location="Hyderabad"`, `status="new"`
with a text dedupe key; call `apply_email_status` with an `application_update`
confirmation (`applied`, `company="Wafer Technologies"`, same title, no
location/link). The existing row becomes `applied`, `applied_at` is set, exactly
one history row starts `auto: application_update`, and no duplicate job exists.
This is an opt-in `test_db.py` case and stays **skipped** here because `0001` is
not applied (`RUN_DB_TESTS=1` was not run).

**`received_at`.** Sourced from the top-level Gmail `internalDate` (epoch ms),
falling back to the `Date` header (naive → UTC); unparsable values give `null`.
The column on `processed_emails` is nullable with no backfill — old rows show
"—" in the table/detail. A retry keeps the first observed value
(`COALESCE(existing, excluded)`). It is the arrival time of the email that
created the job (`jobs.email_id`), not of a later status email; that email's id
is in the `auto:` history note. `created_at`/`updated_at` remain separate.

**Source-email URL.** `web/src/lib/source-email.ts` returns
`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(emailId)}` for an id
and `null` otherwise, with a fixed host. The table adds an `Open` column and the
detail a permanent "Open in Gmail" row; both use `target="_blank"` and
`rel="noopener noreferrer"`. The detail Posting row now shows only `job.link` or
"—"; the raw Email id row is kept for debugging.

**Sync-cost decision.** `list_message_ids` calls `skip_many` once per 100-message
page, so the pipeline does one `SELECT … WHERE email_id = ANY(%s)` per page
instead of one `is_processed` query per message. `updated_at` changes only when
an upsert actually fills `location`/`apply_email`/`link`. No history cursor:
Gmail prices `messages.list` at ≈1 quota unit per page and `messages.get` at
≈5 units per message, so a 500-message run spends ~2 500 get units against only
a handful of list units; the project's daily quota is large (10^9) and the
per-user rate is the binding limit, not list calls. Advancing a cursor past
messages the 500/run cap left unprocessed would silently drop mail, so it is
not worth a few list units. Safe future design: persist a `historyId` and
advance it **only after a fully drained, failure-free run**, falling back to the
fixed `GMAIL_LOOKBACK_DAYS` window on 404/expired history or any partial run;
decision 6 (fixed lookback, ledger-only skips) is unchanged.

**Files created.** `worker/src/worker/status.py`, `worker/tests/test_status.py`,
`web/src/lib/source-email.ts`, `web/src/lib/source-email.test.ts`, plus the
generated `web/drizzle/0001_omniscient_songbird.sql`, `web/drizzle/meta/_journal.json`
and `web/drizzle/meta/0001_snapshot.json`.

**Files edited.** `worker/src/worker/{models,extractor,eval,gmail_client,db,pipeline}.py`,
`worker/tests/{fakes,test_gmail_client,test_extractor,test_pipeline,test_db}.py`, all
16 `worker/tests/samples*/**.expected.json`, `web/src/server/db/schema.ts`,
`web/src/server/trpc/contracts.ts`, `web/src/server/jobs/{queries,detail,map,mutations}.ts`,
`web/src/components/jobs/{JobsTable,JobDetailView}.tsx`,
`web/src/server/jobs/map.test.ts`, `web/src/lib/board.test.ts`, `SPEC.md`
(§5.2, §5.3, §6.1, §6.2, §7.2, §9, §10 and new decision 30 only), this file.
Unchanged: the link resolver, URL policy, filter, dedupe keys, lookback, retries,
queue, drafts feature (task 10), `REVIEW.md`, `prompts/**`, package manifests,
Dockerfiles, `.dockerignore` files, compose files, secrets and `.env`.

**Commands and exact results** (intermediate targeted runs used source bind
mounts for fast iteration; every command below used the baked images):

| Command | Result |
|---|---|
| `git status`; `git --no-pager log --oneline -10` | only `?? prompts/task-11.md`; HEAD `69ec0b6` |
| `docker build -t job-tracker-worker ./worker` | pass |
| `docker run --rm job-tracker-worker pytest tests/test_status.py tests/test_gmail_client.py tests/test_extractor.py tests/test_pipeline.py -q` | **223 passed** |
| `docker run --rm job-tracker-worker pytest` | **369 passed, 19 skipped** (baseline 253/13; the 19 skips are the opt-in DB cases, including 6 new ones) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | `All checks passed!` |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | `39 files already formatted` |
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (build runs `next build`, green before and after the web edits) |
| `docker run --rm -e DATABASE_URL=<dummy localhost URL> -v "${PWD}/web/drizzle:/app/drizzle" job-tracker-web-builder npm run db:generate` | generated `0001_omniscient_songbird.sql`: `ALTER TABLE "processed_emails" ADD COLUMN "received_at" timestamp with time zone;`; `_journal.json` and `0001_snapshot.json` updated; no DB connection |
| `docker run --rm job-tracker-web-builder npm test` | **128 passed (18 files)** (baseline 124 / 17 files); pre-existing non-fatal Vite config warning |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass (`tsc --noEmit`) |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — no ESLint warnings or errors (only `next lint` deprecation notice) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |

No `.env` or `secrets/` value was read or printed, no live Gmail or Ollama call
ran, no URL was fetched, no DB migration was applied and no row was written,
updated or deleted. Nothing was committed or staged. The `DATABASE_URL` used for
`db:generate` was a dummy localhost URL required by `drizzle.config.ts`;
`drizzle-kit generate` does not connect.

**Owner action.** Run `docker compose up -d --build`; the `migrate` service
applies `0001` before web/worker start. Old rows show "—" for Email received
(no backfill). Live verification of automatic status needs a future confirmation
email; the existing 11 Naukri rows and their links are unchanged.

---

## Session notes — fix 6 (verified links + resolver + source-email fallback)

**Owner's requests.** (1) Do not store arbitrary links from mail without a
deterministic safety check — a local 7B model cannot certify a URL, so the safety
decision is rule-based and never fetches the link; (2) if the extractor still misses a
link present in the email, ask the local Ollama model to pick one, but only from a
vetted candidate list and never by inventing a URL; (3) when a job has no link, show
the source email instead.

**Accepted non-goals.** No URL fetching, crawling, DNS lookup, HEAD/GET, VirusTotal or
reputation service; the worker never contacts a URL found in an email. "Safety" is a
string-only allow/deny decision plus the UI rules. No new dependency, no schema or
migration, no DB read/write, no retry/lookback/filter/queue change, no change to the
main extraction prompt rules, no task-10 change and no `REVIEW.md` edit.

**URL policy (`worker/src/worker/url_safety.py`).** `is_safe_http_url` rejects
non-`http(s)` schemes, missing hosts, userinfo, URLs over 2 000 chars, IP-literal hosts
(IPv4/IPv6), `localhost`/`.localhost`/`.local`/`.internal`, the listed shorteners
(`bit.ly`, `t.co`, `tinyurl.com`, `goo.gl`, `ow.ly`, `buff.ly`, `is.gd`, `shorturl.at`,
`tiny.cc`, `rb.gy`, `cutt.ly`, `rebrand.ly`, `lnk.to`, `l.facebook.com`,
`l.instagram.com`) and `google.com`/`www.google.com` path `/url`. Non-default ports and
`.test`/`.example` hosts stay allowed; IDN/punycode is not decoded. `safe_links`
extracts `https?://` substrings, strips trailing `).,;:!?]}'"`, filters by this
policy, dedupes exactly and returns at most 60 by default. `link.py` now treats an
unsafe URL exactly like an unusable one (`(None, text:<hash>)`); `gmail_client.py`
applies the same guard before adding an anchor target.

**Resolver contract.** After a valid extraction (first try or repaired), one extra
call to the same local Ollama model runs only when a job has a null link and a vetted,
unused candidate exists. It receives only numbered null-linked jobs (title/company/
location, length-capped) and numbered candidate URLs — never the email body. Its
schema is `LinkResolution` (`{links:[{job:<int>,link:<int|null>}]}`), the prompt says to
choose only from the list and never invent a URL, and validation ignores unknown or
duplicate job indices, out-of-range or reused candidate indices and `null` entries.
Invalid JSON, pydantic errors and transport errors leave links null, log only the
exception class name, and never fail or retry the email.

**REVIEW notes 1–3 fixed.** An `href` is captured only for `<a>` tags (not `<link>` or
`<area>`); the `Links:` block now appends only the candidate URLs missing from the
chosen body instead of being suppressed by any unrelated `http(s)`; and "already
present" is decided against the **truncated** body (`body[:12_000]`) before appending.
The existing plain-body-with-URL test was updated to the new intended behaviour.

**UI fallback.** `JobDetailView.tsx` keeps an existing `job.link` anchor unchanged;
otherwise, when `job.emailId` exists, the Posting line renders "View source email"
linking to `https://mail.google.com/mail/u/0/#all/<encodeURIComponent(job.emailId)>`
with `target="_blank"` and `rel="noopener noreferrer"`. With neither value it still
shows "—". No list/board view, contract or schema change.

**Files created.** `worker/src/worker/url_safety.py`, `worker/tests/test_url_safety.py`.
**Files edited.** `worker/src/worker/{gmail_client,link,extractor,models}.py`,
`worker/tests/{test_gmail_client,test_link,test_extractor,test_pipeline}.py`,
`web/src/components/jobs/JobDetailView.tsx`, `SPEC.md` (§5.1, §6.4, §7.2 step 5, §10,
decision 29 only), `NOTES.md`. Unchanged: the schema and migrations, DB code, pipeline
behaviour, retry/lookback/filter/queue, the main extraction prompt (rule 5), the
task-10 drafts feature, and the web contracts (`JobDetail.emailId` already existed).

**Commands and results.**

- `docker build -t job-tracker-worker ./worker` → image built.
- `docker run --rm job-tracker-worker pytest` → `237 passed, 13 skipped`.
- `docker run --rm job-tracker-worker ruff check --no-cache .` → `All checks passed!`
- `docker run --rm job-tracker-worker ruff format --check --no-cache .` →
  `37 files already formatted`.
- `docker build --target builder -t job-tracker-web-builder ./web` → image built.
- `docker run --rm job-tracker-web-builder npm test` → `124 passed` in `17 files`.
- `docker run --rm job-tracker-web-builder npm run typecheck` → pass (`tsc --noEmit`).
- `docker run --rm job-tracker-web-builder npm run lint` → pass (`✔ No ESLint warnings or errors`).
- `docker run --rm job-tracker-web-builder npm run build` → pass.

No `.env` or `secrets/` value was read or printed, no live Gmail/Ollama call ran, no
worker/queue-worker service or batch was started, no URL was fetched or resolved, no DB
row was read or written, and nothing was committed or staged. The 11 existing Naukri
rows stay link-less; they now show the source-email fallback in the UI.

**Residual risks.** The resolver can still map a vetted candidate to the wrong job —
it can only choose from the email's own links. IDN/punycode hosts are not decoded. A
malicious email can still point to a real malicious site: the UI link must be treated
as "a link from the email", not "verified safe".

---

## Session notes — fix 5 (HTML links preserved)

**Live evidence (read-only query).**

| source | jobs | with link | link NULL |
|---|---|---|---|
| naukri | 11 | 0 | **11** |
| indeed | 10 | 10 | 0 |
| wellfound | 5 | 5 | 0 |
| linkedin | 4 | 3 | 1 |
| other | 1 | 0 | 1 |

All 11 Naukri rows came from one email (`1a230a2d3b9f7965`, ledger `ok`), each with
`link NULL` and a `text:` dedupe key; the other two NULL links are one-off missing
URLs, not a digest-wide loss.

**Root cause.** `worker/src/worker/gmail_client.py` stripped HTML with `_HTMLText`,
whose `handle_starttag` only tracked `<script>/<style>/<head>` and ignored `href`.
`get_message` used the `text/plain` part when present and otherwise the stripped
HTML, so an HTML-only message (or a plain stub without URLs) gave the extractor
titles, companies and locations but no URL. Prompt rule 5 then correctly returned
`link: null`, and `normalize_link(None, …)` stored `link = NULL` with a `text:` key.
`link.py` already handles Naukri path ids and `jobId` query parameters; the URL
simply never reached it.

**Before/after proof.** The new `test_html_only_body_keeps_anchor_targets` failed on
the unfixed code with
`AssertionError: assert ('https://www.naukri.com/job-listings-data-analyst-acme-10000001' in 'ApplyEmailJSTopRelative')`
— the href was dropped from the body. After the fix the Gmail client test file
passes (24 passed); the body contains the Naukri URL and `Apply`, and excludes
`mailto:`, `javascript:`, `#top` and relative targets.

**Fix and limits.** `_HTMLText` now collects `http(s)` anchor targets during the
existing tag pass: stripped, exact-deduplicated, capped at **200** URLs and
**2 000** characters per URL, skipped inside `<script>/<style>/<head>` and for
`mailto:`, `tel:`, `javascript:`, `data:`, fragments and relative URLs. `get_message`
still prefers `text/plain`; it appends one `Links:` block only when the chosen body
contains no `http://`/`https://` and links were found, and caps the final body at
**12 000** characters (`MAX_BODY_CHARS`, mirroring `extractor.MAX_BODY_CHARS`) with
the `Links:` block never cut. Anchor-free HTML output is unchanged
(`Hello &amp; welcome` → `Hello & welcome`). Bodies and URLs stay in memory only.

**Files edited.** `worker/src/worker/gmail_client.py`,
`worker/tests/test_gmail_client.py`, `SPEC.md` (§7.2 step 3 and new decision 28 in
§12 only), `NOTES.md`. Unchanged: `extractor.py` (prompt rules, including rule 5),
`link.py`, `pipeline.py`, `db.py`, the consumer/scheduler, the schema and migrations,
dependencies, the web app and the task-10 drafts feature. `REVIEW.md` untouched.

**Commands and results.**

- `docker build -t job-tracker-worker ./worker` → image built.
- Before fix: `docker run --rm job-tracker-worker pytest tests/test_gmail_client.py -q -k keeps_anchor_targets`
  → `1 failed, 18 deselected` (assertion above).
- After fix: `docker run --rm job-tracker-worker pytest tests/test_gmail_client.py -q`
  → `24 passed`.
- `docker run --rm job-tracker-worker pytest` → `179 passed, 13 skipped`.
- `docker run --rm job-tracker-worker ruff check --no-cache .` → `All checks passed!`
- `docker run --rm job-tracker-worker ruff format --check --no-cache .` →
  `35 files already formatted`.

No `.env` or `secrets/` value was read or printed, no live Gmail or Ollama call ran,
no worker/queue-worker service or batch was started, no row was written, updated or
deleted, and nothing was committed or staged.

**Stale rows / owner decision.** The 11 existing Naukri rows keep `link NULL`. Their
source email is already in `processed_emails` with status `ok`, so the next sync
skips it (`is_processed`); this fix affects future emails only. `SPEC.md` §5.1
already records the accepted limitation that a job first seen without a link
(`text:` key) and later with one (`naukri:<id>` key) becomes two rows: re-processing
that email would add 11 new linked rows next to the 11 link-less ones. Nothing was
merged or deleted; that is the owner's decision. Live proof requires a **future**
Naukri alert — the mailbox was not read in this session.

---

## Session notes — fix 4 (worker commits)

**Root cause.** `JobStore.conn` called `psycopg.connect(...)` with the default
`autocommit=False`. The pipeline's first statements are SELECTs
(`list_retryable_failed_ids`, `is_processed`), so psycopg opened an implicit
transaction; `Connection.transaction()` then created a **savepoint** instead of
issuing `BEGIN`/`COMMIT` and only released it on exit. `run_batch`'s
`finally: store.close()` therefore rolled back the whole batch, while the logged
counts came from in-memory `BatchReport` fields.

**Evidence (from the live database).** A batch logged `fetched=163 …
jobs_inserted=320 jobs_updated=130 duration=1991.98s`, but `jobs.stats` and `psql`
showed `count(*) = 0` for `jobs`, `processed_emails` and `status_history`.
`pg_stat_user_tables` for `jobs` showed `n_tup_ins=334`, `n_tup_del=11`,
`n_dead_tup=0`, `relpages=14` (rows inserted, no DELETE/TRUNCATE), and
`pg_stat_activity` showed the worker connection **"idle in transaction"**
immediately after `INSERT INTO processed_emails`.

**Before/after proof.** `test_run_batch_persists_jobs_visible_to_second_connection`
failed on the unfixed code with `assert 0 == 1` (0 job rows visible from a second
connection) and passes after the fix; the second connection now sees the job, the
`processed_emails(status='ok')` row and exactly one `status_history` row.

**Why the existing DB tests missed it.** The `db` fixture called
`store.conn.commit()` manually and every assertion read through the **same**
connection, so uncommitted rows looked correct. The web app reads through a
different connection, which is why the UI stayed empty.

**Fix.** `psycopg.connect(..., row_factory=dict_row, autocommit=True)` in
`JobStore` and an updated `db.py` module docstring. `pipeline._process_one`'s
`with store.transaction():` still wraps the job upserts and the `ok` ledger row in
one real transaction per email; `upsert_jobs`'s nested transaction is now a
savepoint there and a real transaction when called standalone. The `jobs_link_unique`
savepoint fallback, the SQL strings, upsert/fill-empty rules, retry and dedupe logic
are unchanged. No explicit `commit()`/`rollback()` calls were added and no pool was
introduced. The existing `store.conn.commit()` calls in `test_db.py` are harmless
no-ops under autocommit and were left in place.

**Files edited.** `worker/src/worker/db.py`, `worker/tests/test_db.py` (two opt-in
regression tests), `NOTES.md`. Unchanged: `worker/src/worker/pipeline.py`, the
consumer/scheduler/run/cli/config, every SQL string, the schema and migrations,
dependencies, the web app and the task-10 drafts feature.

**Commands and results (all from the repo root).**

- Before fix, new test only:
  `docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -k persists_jobs_visible_to_second_connection -q`
  → `1 failed, 184 deselected` (`assert 0 == 1`; 0 rows from the second connection).
- After fix, full opt-in DB suite:
  `docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q`
  → `13 passed, 173 deselected`.
- Offline: `docker build -t job-tracker-worker ./worker`,
  `docker run --rm job-tracker-worker pytest` → `173 passed, 13 skipped`.
- `docker run --rm job-tracker-worker ruff check --no-cache .` → `All checks passed!`
- `docker run --rm job-tracker-worker ruff format --check --no-cache .` →
  `35 files already formatted`.

No `.env` or `secrets/` value was read or printed, no live Gmail or Ollama call ran,
no batch or compose `worker`/`queue-worker` service was started, and nothing was
committed or staged. The pre-existing empty tables were not deleted or repaired.

**Owner follow-up.** Rebuild/restart the worker and run one sync; the jobs then
appear on `/`. Task 10's live draft verification stays pending owner action and is
blocked until jobs actually persist.

---

## Session notes — task 9 (Redis queue + Sync now)

All Python/pytest/ruff checks ran in the `job-tracker-worker` image via plain
`docker run` (never `docker compose run worker` / `queue-worker`, no `secrets/` bind
mount). All Node/npm checks and the web dependency resolution ran in
`job-tracker-web-builder`. `.env` and `secrets/` were never opened, read, printed,
grepped, hashed or copied; no Redis URL with credentials, connection string,
password, token, email body, subject, sender or address appears here or in any
log. The compose web binding stayed `127.0.0.1:${WEB_PORT:-3000}:3000`; `db`,
`worker` and `queue-worker` publish no ports. Nothing was committed or staged.

**Baseline deviation.** The prompt expected an uncommitted task-8 set at HEAD
`cb37b9c`; actual HEAD was `5db735d` ("Implement task 8 security and code review
fixes") with only `prompts/task-9.md` untracked. The task-8 fixes are therefore
already committed and were treated as the current state. No task-8 file was
reverted or edited. `REVIEW.md` had no open BLOCKER/SHOULD FIX, so task 9 was not
blocked.

**Files touched**

- Created: `worker/src/worker/{queue,consumer}.py`,
  `worker/tests/{test_queue,test_consumer,test_cli}.py`,
  `web/src/server/sync/{client,status,client.test,status.test}.ts`,
  `web/src/server/trpc/routers/sync.ts`,
  `web/src/components/sync/SyncNowPanel.tsx`.
- Edited: `worker/src/worker/{config,run,cli}.py`, `worker/requirements.txt`,
  `worker/tests/test_run.py` (one `run_queue` delegation test), `docker-compose.yml`,
  `.env.example`, `SPEC.md` (only §4, §9, §11, §13), `README.md`
  (short "Manual sync (optional)" subsection), `web/src/server/trpc/contracts.ts`,
  `web/src/server/trpc/root.ts`, `web/src/app/emails/page.tsx`,
  `web/package.json`, `web/package-lock.json`, this file.
- Unchanged: `web/src/server/db/schema.ts`, `web/drizzle/`, worker SQL,
  `pipeline.py`, `db.py`, `scheduler.py`, Gmail/Ollama/extractor/filter/link/models/
  logging_setup modules, every existing job/email procedure, existing test fixtures
  and `REVIEW.md`. No table, migration, `runs` table, `emails.list` implementation,
  Gmail send/compose path or live batch was added. No Dockerfile, `.dockerignore`,
  `web/src/lib/**`, jobs/board components or v1 binding was changed.

**Contract and behaviour**

- Keys: `jobtracker:sync:requests` (list of
  `{"request_id":"<uuid>","requested_at":"<ISO-8601>"}`),
  `jobtracker:sync:queued` (marker, `NX EX 600`, deleted by the consumer on take),
  `jobtracker:sync:status` (hash). The only values stored are a request id, timestamps,
  counts, a state, the pipeline `run_id` and an exception class name.
- State machine: `idle` → `queued` (web request) → `running` (consumer) → `done`
  or `failed`. `sync.request` checks the marker first; a second pending click returns
  `already_queued` and writes nothing. Any Redis error cleans the marker best-effort
  and returns `redis_unavailable` (never a 500 or error text). `sync.status` reports
  `available: false` when Redis cannot be reached and `status: null` for malformed or
  unknown hashes; the zod output schemas are strict.
- Consumer: one `run_batch` per request, at most 3 attempts on a run-level or
  unexpected exception with injected backoff (default 5 s / 30 s, capped at 30 s);
  only exception class names are logged/stored. Redis outages back off, keep the
  process alive and never run a batch. SIGTERM sets the stop event, the previous
  handler is restored and the queue is closed in `finally`. Per-email retries are
  still the pipeline's `attempts < 3` ledger; no second retry mechanism was added.
- The web client is lazy, has a 2 s connect/socket timeout, `reconnectStrategy: false`,
  resets the cached client after a failure, and accepts an injected factory for tests.
  The UI polls `sync.status` every 10 s, invalidates it after a request, and disables
  the button while pending or `queued`/`running`.
- Deviation: `backoff_seconds` is typed `Sequence[float]` instead of a fixed tuple so
  tests can inject short waits; the default and behaviour are unchanged. Because the
  UI disables a pending button, the "second click while queued" smoke check was made
  directly against the `sync.request` tRPC endpoint (same procedure the button calls).

**Verification — every command and exact result**

| Command | Result |
|---|---|
| `git status --short`; `git --no-pager log --oneline -10` | only `?? prompts/task-9.md`; HEAD `5db735d` (task 8 already committed) |
| `docker build -t job-tracker-worker ./worker` | pass (rebuilt after dependency/edit changes) |
| `docker run --rm --entrypoint pip job-tracker-worker index versions redis` | latest `8.2.0`; pinned as `redis==8.2.0` |
| `docker run --rm job-tracker-worker pytest` | pass — **161 passed, 11 skipped** (opt-in DB cases) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | pass |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | pass — 35 files already formatted |
| web npm temp-dir resolution (`npm install redis@latest --save` in builder image) | `redis@6.4.0`, written to both manifests; temp dir deleted |
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (also runs `next build`) |
| `docker run --rm job-tracker-web-builder npm test` | pass — **84 passed (13 files)**; pre-existing non-fatal Vite config warning |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass (only `next lint` deprecation warning) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| `docker compose config --services` | `db`, `migrate`, `web`, `worker` |
| `docker compose --profile queue config --services` | `db`, `migrate`, `redis`, `queue-worker`, `web`, `worker` |
| `docker compose config --quiet`; `docker compose --profile queue config --quiet` | both pass (no output) |
| `docker compose build web`; `docker compose up -d db migrate web`; `docker compose ps -a migrate` | pass; `Exited (0)` |
| `GET /api/trpc/meta.health` from browser | 200 `{"result":{"data":{"status":"ok",...}}}` |
| `docker compose --profile queue up -d redis`; `redis-cli ping` | pass — `PONG` (first immediate attempt refused before health; retried after healthy) |
| browser `/emails`, profile off | rendered; "Queue unavailable — the scheduled sync still runs"; `emails.list` placeholder; 0 console errors |
| browser **Sync now** click ×1 | "Sync requested", button disabled, state `queued`; `LLEN` = `1`; hash fields only `state`, `requestId`, `queuedAt` |
| `sync.request` while queued (API form of the second click) | `already_queued`; `LLEN` still `1` |
| `docker compose --profile queue stop redis`; browser click again | "Queue unavailable — the scheduled sync still runs"; `sync.request` 200 `redis_unavailable`; 0 console errors; page still rendered |
| cleanup | `DEL jobtracker:sync:requests jobtracker:sync:queued jobtracker:sync:status` → `3`; Redis stopped; `db`/`migrate`/`web` left running as found |

**Explicitly not run**

- No `queue-worker` or `worker` compose service, live Gmail batch, Ollama call, real
  mailbox or `secrets/` mount: both services bind `secrets/` and would read the owner's
  mailbox. Fake-batch consumer tests are the proof.
- No live queue batch: no consumer was started against real Redis; the only Redis used
  was the profile smoke with a status hash and one synthetic request id.
- No schema/migration verification beyond confirming the files are unchanged; no
  `docker compose down -v`, no unrelated container changes, no full `docker compose config`.
- No `emails.list` implementation or verification; no `docker compose exec db env`.

**Resolved versions:** `worker redis 8.2.0` (`worker/requirements.txt`),
`web redis 6.4.0` (`web/package-lock.json`); both recorded in the table above.
Nothing was committed and no `.env`/`secrets/` value was read or printed.

---

## Review fix — sync queue status and enqueue hardening

`REVIEW.md` has no BLOCKER and five open SHOULD FIX items against the task-9 sync
queue. This session fixes and verifies only those five; it does **not** start task 10,
add `gmail.compose`, a draft builder, `jobs.draft_id`, a send path or any drafting UI.
`REVIEW.md` itself was not edited.

**Baseline deviation.** The prompt described an uncommitted task-9 set at HEAD
`5db735d`; actual HEAD was `022e961` ("feat(sync): implement Redis-backed manual sync
queue and client") with a clean working tree. The task-9 set is already committed and
was treated as the current state; nothing was reverted, staged or committed.

**Findings and fixes**

1. Partial enqueue left a permanent `queued` state. `requestSync` now `DEL`s
   `jobtracker:sync:status` before writing the queued hash, and on any failure after
   the marker is set it best-effort deletes `MARKER_KEY` **and** `STATUS_KEY` in one
   `del(...)` call before returning `redis_unavailable`. The marker keeps `NX EX 600`
   semantics, so a second click still returns `already_queued`.
2. `queued`/`running` status never cleared. Every status write now refreshes a TTL:
   600 s for the web's queued hash (same as the marker), 7200 s (2 h) after
   `mark_running`, 86400 s (24 h) after `mark_done`/`mark_failed`. A `queued` hash
   disappears with its marker when no consumer takes the request; a `running` hash
   from a dead consumer disappears after 2 h. Once gone, `sync.status` returns
   `status: null` and the panel re-enables and shows "No sync run recorded yet."
   No contract field was added; `status.ts`/`contracts.ts` are unchanged.
   Accepted trade-off: a manual request whose consumer never starts can be enqueued
   again after the marker TTL, and the last-run display is only kept for 24 h.
   Duplicate manual batches remain harmless because the pipeline's dedupe keys and
   ledger are idempotent.
3. `mark_running`/`mark_failed` kept stale fields. `mark_running` now `HDEL`s
   `runId`, `finishedAt`, the seven count fields and `lastErrorClass`, then `HSET`s
   `state`, `requestId`, `startedAt` (keeping `queuedAt`). `mark_failed` `HDEL`s
   `runId` and all seven counts, then `HSET`s `state`, `finishedAt` and the
   `_safe_class_name`-filtered `lastErrorClass` (keeping `requestId`/`queuedAt`/
   `startedAt`). `mark_done` keeps its full overwriting mapping. All writes go
   through `_call` and refresh the TTL.
4. SIGTERM during retry backoff left state `running`. The consumer now best-effort
   `mark_failed("ShutdownInterrupted")` before breaking the attempt loop; a
   `QueueUnavailableError` there is logged by class name only and never escapes.
   A clean stop before taking a request still writes nothing.
5. A taken request could be lost if `mark_running` failed. `SyncQueue.requeue`
   pushes the original `{request_id, requested_at}` payload back onto the requests
   list. The consumer catches `QueueUnavailableError` from `mark_running`, logs only
   class names (including a failed `requeue`), applies the normal capped outage
   backoff, increments `outage_index` and continues without running a batch.

Privacy is preserved: no payload, URL, id, body or error text is written or logged
beyond the existing request-id and exception-class-name rules.

**Regression tests added (fakes only, no Redis/network/DB/secrets)**

- Web `client.test.ts`: `DEL STATUS_KEY` precedes `HSET`, `EXPIRE` follows with 600;
  `lPush` and `hSet` failures delete both keys, return `redis_unavailable` and allow a
  later queue; `already_queued` writes neither hash nor request. `FakeRedis` now
  implements `expire` and accepts variadic `del`.
- Worker `test_queue.py`: TTLs 7200/86400 and failure of `expire`/`hdel` mapping to
  `QueueUnavailableError` without the URL; `mark_done` → `mark_running("req-2")`
  clears `runId`/`finishedAt`/all counts and keeps `queuedAt`; `mark_done` →
  `mark_failed("RuntimeError")` leaves no old run id/counts; `requeue` restores the
  payload and its failure stays content-free; a fake `mark_done` hash uses exactly the
  camelCase keys accepted by the web `parseSyncStatus` field set (key-name parity),
  with the sentinels absent from the hash.
- Worker `test_consumer.py`: `mark_running` failure requeues the same request, skips
  the batch and processes it on the next `take`; `requeue` failure logs only class
  names and still exits 0; SIGTERM during the first retry backoff yields exactly one
  `mark_failed("ShutdownInterrupted")`, no further attempt and exit 0; failure of
  that `mark_failed` is also class-name-only. Sentinels stay absent from events,
  status and logs.

**Verification — every command and exact result**

| Command | Result |
|---|---|
| `git status --short`; `git --no-pager log --oneline -10` | clean tree; HEAD `022e961` (task 9 already committed) |
| `docker build -t job-tracker-worker ./worker` | pass (rebuilt after formatting) |
| `docker run --rm job-tracker-worker pytest` | pass — **173 passed, 11 skipped** (opt-in DB cases; baseline 161 passed) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | pass — All checks passed |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | pass — 35 files already formatted (first run flagged `test_queue.py`; formatted in-container, rebuilt image, re-ran) |
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (includes `next build`) |
| `docker run --rm job-tracker-web-builder npm test` | pass — **87 passed (13 files)**; baseline 84; pre-existing Vite config warning |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — no ESLint warnings/errors (only `next lint` deprecation notice) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| `docker compose config --quiet`; `docker compose --profile queue config --quiet` | both pass (no output) |
| `docker compose config --services` | `db`, `migrate`, `web`, `worker` |
| `docker compose --profile queue config --services` | `db`, `migrate`, `web`, `worker`, `redis`, `queue-worker` |
| `docker compose build web`; `docker compose --profile queue up -d redis`; `docker compose up -d web` | pass; `redis` healthy, `web` running, `migrate` exited 0 |
| `POST /api/trpc/sync.request` (first, API form of "Sync now") | `queued: true`; `LLEN jobtracker:sync:requests` = `1`; `TTL jobtracker:sync:status` = `592` (not `-1`); `HGETALL` = only `state`/`requestId`/`queuedAt` |
| a later `sync.request` while the marker existed | `already_queued`; no extra request written |
| stale-hash smoke: `DEL jobtracker:sync:queued`, `HSET status runId old-run fetched 99 state done`, then `sync.request` | new queued hash contains only `state`/`requestId`/`queuedAt` (no `runId`/counts); TTL `576` |
| cleanup | `DEL jobtracker:sync:requests jobtracker:sync:queued jobtracker:sync:status` → `3`; Redis stopped again; `db`/`web` left running and `migrate` left exited 0 as found |

During the smoke, one `sync.request` returned `redis_unavailable` on the first POST
after an idle gap and the immediately following POST succeeded; no URL or error text
was logged or returned. The fakes cover the contract paths; this is the existing
out-of-scope cached-client behaviour (NOTE 2 in `REVIEW.md`), not a new contract field.

**Explicitly not run**

- No `worker` or `queue-worker` compose service, no live Gmail/Ollama batch, no real
  mailbox and no `secrets/` mount: both services mount `secrets/` and would read the
  owner's mailbox. No queue consumer was started against Redis.
- No schema/migration change or verification beyond confirming the files are
  unchanged; no full `docker compose config`, no `docker compose exec db env`, no
  `docker compose down -v`.

**Files touched**

- Edited: `web/src/server/sync/client.ts`, `web/src/server/sync/client.test.ts`,
  `worker/src/worker/queue.py`, `worker/src/worker/consumer.py`,
  `worker/tests/test_queue.py`, `worker/tests/test_consumer.py`, this file.
- Unchanged: `web/src/server/sync/status.ts`, `status.test.ts`,
  `SyncNowPanel.tsx`, `emails/page.tsx`, tRPC contracts/root/router, DB schema,
  `web/drizzle/`, worker `pipeline/db/run/config/cli/scheduler` and all
  Gmail/Ollama/extractor/filter/link/models/logging modules, compose bindings,
  Dockerfiles, `.dockerignore`, `.env.example`, `README.md`, `SPEC.md`, `REVIEW.md`,
  package manifests and every v1 code path. No new dependency, no contract change,
  no migration and no task-10 feature.

**Deviation:** `expire` is declared optional on the web `SyncRedis` interface and
called with `?.` so the out-of-scope `status.test.ts` fake still satisfies the
interface; the real node-redis client implements it and the Redis smoke confirms the
600 s TTL. No out-of-scope file was edited. No `.env`/`secrets/` value was read or
printed, and nothing was staged or committed.

`### [x] 9` stays checked (task-9 behaviour is restored, not extended) and `### [ ] 10`
stays unchecked: **task 10 remains blocked until `REVIEW.md` SHOULD FIX 1–5 are
verified fixed** and re-reviewed. This session does not start task 10.

---

## Review fix — take() marker loss and required status TTL

`REVIEW.md` round 2 has no BLOCKER and two open SHOULD FIX items. This session fixes
and verifies only those two; it does not start task 10 and does not edit
`REVIEW.md` or `prompts/task-10.md`.

**Baseline deviation.** HEAD was `dd78d22` ("Enhance sync queue status handling and
error resilience") with a clean tracked tree and only the untracked workflow prompt
`prompts/fix-3.md`; the round-1 five-finding fix set is already committed. Nothing
was reverted, staged, amended or committed.

**Findings and fixes**

1. A popped request could still be lost. In `SyncQueue.take()` the marker delete is
   now wrapped in `try/except QueueUnavailableError`: on failure it logs
   `type(exc).__name__` only and still returns the parsed `SyncRequest`. `BLPOP`
   failures still raise, malformed payloads are still discarded, and nothing else
   (`requeue`, `mark_*`, `consumer.py`, `client.ts`) changed for this finding. The
   request is deliberately **not** re-queued in `take()`: the consumer's existing
   `mark_running`-failure path already requeues when Redis is genuinely unavailable,
   and re-queueing here would double-push the payload. The marker expires on its own
   (≤ 600 s), which caps the disabled-button window; the batch proceeds normally.
2. The status TTL was optional. `expire(key, seconds)` is now required on
   `SyncRedis` and called unconditionally as
   `await client.expire(STATUS_KEY, QUEUED_STATUS_TTL_SECONDS)`. The `FakeRedis` in
   `status.test.ts` gained a no-op `expire` (the review explicitly authorised that
   edit). `QUEUED_STATUS_TTL_SECONDS = 600`, the `DEL STATUS_KEY` before the queued
   `HSET`, the 600 s marker `NX EX`, all three request outcomes and
   `validateRequestOutput` are unchanged. No contract, schema or migration changed.

Privacy is preserved: the only new log is a class name; no URL, payload, request id
or error text is logged or returned.

**Regression tests added (fakes only, no Redis/network/DB/secrets)**

- Worker `test_queue.py`: `delete` failure during `take()` still returns the parsed
  request with the same id/timestamp, logs only `QueueUnavailableError`, leaves
  `pushed` empty and the remaining payload queue intact, and a following `take()` on
  a healthy fake works. The old shared parametrization no longer expects `delete`
  to raise, since that behaviour changed by design; sentinels stay absent.
- Web `client.test.ts`: the happy path asserts one `EXPIRE` with
  `{ key: STATUS_KEY, seconds: QUEUED_STATUS_TTL_SECONDS }`; a new `failExpire` fake
  asserts `redis_unavailable` with no failure text, both keys deleted and a later
  successful queue. The `lPush`/`hSet` failure and `already_queued` tests stay green.

**Verification — every command and exact result**

| Command | Result |
|---|---|
| `git status --short`; `git --no-pager log --oneline -10` | tracked tree clean, only `?? prompts/fix-3.md`; HEAD `dd78d22` |
| `docker build -t job-tracker-worker ./worker` | pass (rebuilt after edits) |
| `docker run --rm job-tracker-worker pytest` | pass — **173 passed, 11 skipped** (one old parameter case replaced by one new regression; baseline 173 passed) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | pass — All checks passed |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | pass — 35 files already formatted |
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (includes `next build`) |
| `docker run --rm job-tracker-web-builder npm test` | pass — **88 passed (13 files)**; baseline 87; pre-existing Vite config warning |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — no ESLint warnings/errors (only `next lint` deprecation notice) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| `docker compose config --quiet`; `docker compose --profile queue config --quiet` | both pass (no output) |
| `docker compose config --services` | `db`, `migrate`, `web`, `worker` |
| `docker compose --profile queue config --services` | `db`, `migrate`, `worker`, `redis`, `queue-worker`, `web` |
| `docker compose build web`; `docker compose --profile queue up -d redis`; `docker compose up -d web`; `redis-cli ping` | pass — `PONG`; `web` running, `migrate` exited 0 |
| `POST /api/trpc/sync.request` (API form of "Sync now") | `queued: true`; `LLEN jobtracker:sync:requests` = `1`; `TTL jobtracker:sync:status` = `594` (not `-1`); `HGETALL` = only `state`/`requestId`/`queuedAt` |
| a later `sync.request` while the marker existed | `already_queued` |
| cleanup | `DEL jobtracker:sync:requests jobtracker:sync:queued jobtracker:sync:status` → `3`; Redis stopped again; `db`/`web` left running and `migrate` exited 0 as found |

During the smoke, one POST returned `redis_unavailable` before the next POST
succeeded; this is the pre-existing idle cached-client behaviour (round-1 NOTE 2),
outside this scope, and it exposed no URL or error text.

**Explicitly not run**

- No `worker` or `queue-worker` compose service, no live Gmail/Ollama batch, no real
  mailbox and no `secrets/` mount: both services mount `secrets/` and would read the
  owner's mailbox. No queue consumer was started against Redis.
- No schema/migration verification beyond confirming files are unchanged, no full
  `docker compose config`, no `docker compose exec db env`, no `docker compose down -v`.

**Files touched**

- Edited: `worker/src/worker/queue.py`, `worker/tests/test_queue.py`,
  `web/src/server/sync/client.ts`, `web/src/server/sync/client.test.ts`,
  `web/src/server/sync/status.test.ts`, this file.
- Unchanged: `worker/src/worker/consumer.py`, `worker/tests/test_consumer.py`,
  `web/src/server/sync/status.ts`, `SyncNowPanel.tsx`, `emails/page.tsx`, tRPC
  contracts/root/router, DB schema, `web/drizzle/`, worker `pipeline/db/run/config/
  cli/scheduler` and all Gmail/Ollama/extractor/filter/link/models/logging modules,
  `docker-compose.yml`, Dockerfiles, `.dockerignore` files, `.env.example`,
  `README.md`, `SPEC.md`, `REVIEW.md`, `prompts/task-10.md`, package manifests,
  lockfiles and every v1 code path. No dependency, task-10 feature or drafting UI.

No `.env`/`secrets/` value was read or printed, and nothing was staged or committed.

`### [x] 9` stays checked (behaviour restored, not extended) and `### [ ] 10` stays
unchecked: **task 10 remains blocked until `REVIEW.md` SHOULD FIX 1–2 are verified
fixed and re-reviewed.** This session does not start task 10.

---

## Session notes — task 10 (opt-in Gmail drafts)

**Baseline.** HEAD `c83991e` with only the workflow prompt `prompts/task-10.md`
modified by the owner; `REVIEW.md` verdict SAFE TO COMMIT with no open SHOULD FIX, so
task 10 was unblocked. Nothing was reverted, staged, amended or committed.

**Architecture decision.** Draft creation lives in the web app because the UI needs a
synchronous exact preview and there is no worker HTTP channel. The preview and the
created draft use the same server-side builder; the client sends only a job id. The
compose token is opt-in: `docker-compose.drafts.yml` mounts
`secrets/token.compose.json` read-only into `web` alone. The worker keeps only the
read-only token and credentials; the compose token never reaches the worker, an image
layer or `.env`. Without the override the base stack is unchanged and the panel reports
that draft creation is not configured. Token refresh happens lazily on create, with
the access token cached in memory until 60 s before expiry; the preview only checks
file existence. The only Gmail call is `POST https://gmail.googleapis.com/gmail/v1/users/me/drafts`.
There is no send path anywhere.

**Accepted limitation.** A crash after Gmail creates the draft but before the
conditional `jobs.draft_id` update, or two separate server processes racing on one
job, can leave one orphan draft. The conditional update and per-job single-flight make
the normal sequential/double-click case exactly-once; v1 is single-user/localhost.
Recorded under Known limitations as well.

**Files created**

- `scripts/gmail_compose_auth.py` — host-only helper, exactly
  `gmail.compose`, separate `secrets/token.compose.json` default, refuses to write
  `secrets/token.json`, prints only scope/output path (or a class name on failure).
- `docker-compose.drafts.yml` — `web`-only env var + read-only compose-token mount.
- `web/src/lib/drafts.ts` + test — pure deterministic template builder; subject and
  plain-text body from title/company/location/link/apply-email only; strips CR/LF and
  control characters, validates the recipient, rejects over-long fields (subject
  ≤ 200, body ≤ 20 000), typed `DraftInputError`; no notes/email content/ids.
- `web/src/server/drafts/gmail.ts` + test — MIME with CRLF headers, RFC 2047 for
  non-ASCII subjects, wrapped base64 body and unpadded base64url; lazy token read and
  refresh with 10 s timeouts; injected `fetch`/token reader/clock; fixed-message
  `DraftTokenError`, `DraftTransportError`, `DraftApiError`; token cache cleared
  between tests. No token, recipient, subject or body in errors or logs.
- `web/src/server/drafts/create.ts` + test — per-job single-flight, missing-job
  `NOT_FOUND`, missing recipient `BAD_REQUEST`, one Gmail call, conditional
  `draft_id` + `updated_at` update with lost-race re-read, injected dependencies.
- `web/src/server/drafts/preview.ts` + test — same builder plus existence-only token
  availability; `available: false` without reading the token file.
- `web/src/server/trpc/routers/drafts.ts`,
  `web/src/components/jobs/CreateDraftPanel.tsx`.

**Files edited**

- `web/src/server/trpc/contracts.ts` — added `draftJobIdInputSchema`,
  `draftPreviewOutputSchema` (`to`, `subject`, `body`, `available`) and
  `draftCreateOutputSchema` (`created`, `draftId`) plus types; nothing else.
- `web/src/server/trpc/root.ts` — registered `drafts`.
- `web/src/app/jobs/[id]/page.tsx` — renders `CreateDraftPanel` with the job id,
  apply-email presence and stored `draftId`.
- `.env.example`, `README.md`, `SPEC.md` (only §0.5, §8, §9, §10, §11, §13), this file.

Unchanged: all `worker/**`, `pipeline.py`, the Redis queue, `jobs.*` procedures,
`web/src/server/db/schema.ts`, `web/drizzle/`, `docker-compose.yml`, Dockerfiles,
`.gitignore`, both `.dockerignore` files, `scripts/gmail_auth.py`, `secrets/**`,
`REVIEW.md`, `prompts/**`, package manifests/lockfiles, the `127.0.0.1` binding and
every v1 code path. No dependency, migration, contract beyond the two procedures,
scope change, send path or drafting UI beyond the detail-page panel.

**Contract and error mapping**

- `drafts.preview({ jobId })` → `{ to, subject, body, available }` with
  `available` true only when the compose token file exists; `drafts.create({ jobId })`
  → `{ created, draftId }`. A second sequential create returns the stored id with
  `created: false` and makes no Gmail call.
- `DraftInputError` → `BAD_REQUEST`, `DraftTokenError` → `PRECONDITION_FAILED`,
  transport/API errors → `INTERNAL_SERVER_ERROR`; logs contain only
  `[procedure] <ErrorClass>`. No SQL, Gmail, file or token detail escapes.

**Verification — every command and exact result**

| Command | Result |
|---|---|
| `git status --short`; `git --no-pager log --oneline -10` | HEAD `c83991e`; only `M prompts/task-10.md` (owner's prompt, not edited here) |
| `docker build -t job-tracker-worker ./worker` | pass |
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (initial + final rebuild; `next build` included) |
| `docker run --rm job-tracker-web-builder npm test` | pass — **124 passed (17 files)**; baseline 87; one initial fake-hostile-email assertion failed, test corrected, final suite green; pre-existing Vite config warning |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — no ESLint warnings/errors (only `next lint` deprecation notice) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| `docker run --rm job-tracker-worker pytest` | pass — **173 passed, 11 skipped** (opt-in DB cases) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | pass — All checks passed |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | pass — 35 files already formatted |
| auth helper syntax via container `ast.parse` | pass (helper never executed) |
| `docker compose config --quiet`; `docker compose --profile queue config --quiet`; `docker compose -f docker-compose.yml -f docker-compose.drafts.yml config --quiet` | all pass (no output) |
| `docker compose config --services` | `db`, `migrate`, `web`, `worker` |
| `docker compose --profile queue config --services` | `db`, `migrate`, `worker`, `redis`, `queue-worker`, `web` |
| `docker compose -f docker-compose.yml -f docker-compose.drafts.yml config --services` | `db`, `migrate`, `web`, `worker` |
| no-send grep (`messages/send|messages\.send|drafts/send|drafts\.send|gmail\.send`) | pass — no matches in `web/src`/`worker/src` |
| drafts-endpoint grep | one match: `web/src/server/drafts/gmail.ts` (the single constant) |
| `docker compose build web`; `docker compose up -d db migrate web`; `docker compose ps -a migrate` | pass — `Exited (0)` |
| `GET /api/trpc/meta.health` | 200 `ok` |
| UI smoke (no override, no token) | temporary obviously-fake job inserted via SQL; browser detail page rendered **Create draft**; click showed the exact preview, **Create in Gmail** disabled, "Draft creation is not configured on this machine.", 0 console errors; `drafts.preview` returned `available: false`; temporary row deleted (`DELETE 1`, jobs count back to 0); `db`/`migrate`/`web` left as found |

**Explicitly not run**

- No auth helper execution, browser OAuth, real compose token, live Gmail API call or
  real draft; no `worker`/`queue-worker` service, live batch, Ollama call or
  `secrets/` access. The drafts override was validated with `config` only, never
  started. No full `docker compose config`, no `docker compose exec db env`, no
  `docker compose down -v`, no schema/migration verification beyond confirming the
  files are unchanged.

No `.env`/`secrets/` value was read or printed, and nothing was staged or committed.

`### [x] 9` stays checked; **`### [ ] 10` stays unchecked** because the live draft
must be created and reviewed by the owner. The implementation is complete; the only
remaining step is that owner verification. `REVIEW.md` was not edited.

---

## Review fixes — task 6 board + task 5 pagination

All web checks ran in containers with the `job-tracker-web-builder` image; no host
Node toolchain was used. `.env` was never read or printed, `secrets/` was
untouched, the compose binding stayed `127.0.0.1:${WEB_PORT:-3000}:3000`, and
nothing was committed. Two temporary jobs were seeded via `psql` for the browser
check and deleted afterwards (`DELETE 2`); no seed file was created. The task 6
checkbox stays checked because every check passed.

**Files touched**

- Edited: `web/src/lib/board.ts`, `web/src/lib/board.test.ts`,
  `web/src/components/board/BoardView.tsx`, `web/src/components/board/BoardColumn.tsx`,
  `web/src/components/jobs/JobsView.tsx`, `web/src/server/jobs/cursor.ts`,
  `web/src/server/jobs/cursor.test.ts`, this file.
- Created: `web/src/lib/pagination.ts`, `web/src/lib/pagination.test.ts`.
- Untouched: schema, migrations, contracts, tRPC routers/mutations, detail,
  notes editor, `JobCard`, `Pagination.tsx`, filters, queries, worker, compose,
  Dockerfile, package manifests. No new dependencies.

**Fixes**

- **Board optimistic move (`planOptimisticMove`).** Pure helper returns `null`
  unless both source and target columns have data and the job exists with a
  different status. `BoardView.onMutate` now computes the plan first and only
  writes source/target lists (and stats when available) when the plan exists;
  a missing target, missing job, same-status move or failed stats cache can no
  longer leave a card in no column. `onError`/`onSettled` are unchanged.
- **Board drop guard (`canDropOnColumn`).** `BoardColumn` derives `dropAllowed`
  from the null-source / same-status / disabled rule and uses it in
  `handleDrop`, so selected text, external links, same-column drops and drops
  during a pending move make no `jobs.updateStatus` call. Highlighting is
  unchanged.
- **Table stale cursor (`derivePaginationState`).** `JobsView` derives a single
  state from `nextCursor`, `isPlaceholderData`, `isFetching` and the previous
  page stack. Both handlers re-check the fetching flags and the derived
  `hasNext`/`hasPrevious`; the cursor is hidden and navigation disabled while
  placeholder data is displayed. `Pagination.tsx` was not edited.
- **Real cursor validation.** `cursor.ts` keeps the UUID/base64/length/sort/dir
  checks and SQL casts, and adds a UTC calendar check for timestamps,
  `parseDateOnly` for `posted_date`, and a lowercase check for `company`/`title`.
  Impossible timestamps/dates and mixed-case values now fail before SQL.
- **Predicate tests.** `cursor.test.ts` uses `PgDialect.sqlToQuery` to assert
  value comparisons, the id tiebreaker direction, the `posted_date` NULL tail,
  `lower(...)` and enum casts, plus bound params for every sort and direction.
  Assertion strings/params match the real dialect output (e.g.
  `[value, value, UUID]` for value comparisons, `[UUID]` for the NULL tail).

**Verification**

| Command | Result |
|---|---|
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (also runs `next build`) |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — only the `next lint` deprecation warning |
| `docker run --rm job-tracker-web-builder npm test` | 73 passed (11 files; 50 before, +23 new) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| `docker compose build web` | pass |
| `docker compose up -d db migrate web` | web recreated; `docker compose ps -a migrate` → `Exited (0)` |

**Manual browser checks**

| Check | Result |
|---|---|
| `/board`: drag plain text with no card `dragSource` into a column | pass — no `jobs.updateStatus` request, no console error |
| `/board`: same-column drop of a real card | pass — no request, no error |
| `/board`: drag a card from `new` to `applied` | pass — one `jobs.updateStatus` POST, card in Applied, persisted after reload |
| `/board`: simulate one failed column query | not run — the seven list queries are batched; `planOptimisticMove` unit test is the required proof |
| `/?limit=25`: throttled Next/Previous while "Updating…" | not run — not enough rows (0 jobs after cleanup; fewer than 26). `derivePaginationState` unit test covers the state. |

NOTE items 3–5 (task 6) and 4–9 (task 5) remain optional and were not fixed.

---

## Review fix — year-zero cursors

`REVIEW.md` SHOULD FIX 1 (the only open finding; no BLOCKER) is fixed. The check
image was rebuilt after the edits and every check ran in the existing
`job-tracker-web-builder` container. No host Node toolchain, database or web
server was used; `.env` was never read or printed, `secrets/` was untouched, and
nothing was committed. No manual browser or DB check was claimed or run — this
is pure cursor validation.

**Files touched:** `web/src/server/jobs/cursor.ts`,
`web/src/server/jobs/cursor.test.ts`, this file. No other file was edited:
`filters.ts`, contracts, router, queries, schema, migrations, manifests, worker,
compose, Dockerfile, `.env` and `secrets/` are untouched; no new dependencies.

**Change**

- `isValidTimestamp` now returns false when `year < 1`, so `0000-...` timestamps
  fail before reaching `$1::timestamptz`. The existing calendar/time checks and
  `Date` round-trip check are unchanged.
- `dateValue` keeps the `parseDateOnly` check and adds a refine after
  `.nullable()` accepting only `null` or a four-digit year >= 1, so `0000-...`
  posted dates fail before `$1::date`.

**Regression tests** (in `cursor.test.ts`)

- `0000-01-01T00:00:00.000000Z` and `0000-12-31T23:59:59.999999Z` for
  `created_at` → `BAD_REQUEST` via `decodeCursor`; `encodeCursor` rejects the
  same payloads.
- `0000-01-01` and `0000-12-31` for `posted_date` → `BAD_REQUEST` via
  `decodeCursor`; `encodeCursor` rejects the same payloads.
- Year-one boundary: `0001-01-01T00:00:00.000000Z` and `0001-01-01` round-trip
  through `encodeCursor`/`decodeCursor`, so the fix is not over-strict.
- Existing impossible-date, mixed-case and leap-day tests still pass.

**Verification**

| Command | Result |
|---|---|
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (build runs `next build`) |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — only the `next lint` deprecation warning |
| `docker run --rm job-tracker-web-builder npm test` | 75 passed (11 files; 73 before, +2 new) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |

`vitest run` still prints the pre-existing non-fatal Vite native-config warning.
Task 7 remains **blocked** until this fix passes; with this green run it becomes
the next task. It is not marked checked, and tasks 1–6 stay complete. `REVIEW.md`
NOTE items 2–5 were not touched.

---

## Task checklist

Work strictly in this order. Each task is sized for one short session. Do not start a
task before the previous one's definition of done is met.

### [x] 1. compose + db + migrate working end to end

- **Inputs:** `docker-compose.yml`, `.env.example`, `web/Dockerfile` (target `migrate`),
  `web/drizzle.config.ts`, `web/src/server/db/schema.ts`, `web/drizzle/` (empty).
- **Do:**
  - `copy .env.example .env`, set a password.
  - Generate the first migration: `cd web && npm install && DATABASE_URL=postgresql://…@localhost:5432/… npx drizzle-kit generate`.
    (The db has no host port by design — either run generate offline, it only needs the
    schema, or temporarily publish 5432 on 127.0.0.1 for local tooling.)
  - `docker compose up -d db migrate`; inspect `docker compose logs migrate`.
  - Verify tables exist via `docker compose exec db psql -U $POSTGRES_USER -d $POSTGRES_DB -c '\dt'`.
  - Confirm `docker compose config` shows no published port for `db`.
- **Outputs:** `web/drizzle/*.sql` + `meta/`, a running `db`, an exited `migrate` with code 0.
- **Done when:** `migrate` exits 0, `jobs` / `status_history` / `processed_emails` /
  `job_status` / `processed_email_status` all exist, `docker compose down -v && up` is
  repeatable, and `db` is not reachable from the host.

### [x] 2. Drizzle schema + Next.js skeleton + tRPC wiring

- **Inputs:** task 1, `web/src/server/db/schema.ts`, `web/src/server/trpc/*`,
  `web/src/app/*`.
- **Do:**
  - Finish any schema gaps (indexes, enum order), generate/commit migrations.
  - Wire `appRouter` + the route handler; confirm `GET /api/trpc/meta.health` responds.
  - Replace placeholder pages with a layout, nav and empty states.
  - Add the typed tRPC React client provider (already stubbed).
  - Add ESLint config and a `lint` script; keep `strict: true`.
- **Outputs:** running `web` at `http://127.0.0.1:3000`, working health procedure.
- **Done when:** `npm run typecheck` and `npm run build` pass in the container,
  `/api/trpc/meta.health` returns `{status:"ok"}`, and no procedure contains business
  logic yet beyond `meta.health`.

### [x] 3. extractor module (Ollama + schema validation) with tests on samples

- **Inputs:** `worker/src/worker/models.py`, `ollama_client.py`, `extractor.py`,
  `worker/tests/samples/*.json` + `*.expected.json`.
- **Do:**
  - Implement `check_model_available()` (GET `/api/tags`, name match, clear error).
  - Implement `extract(email) -> Extraction` with `format=model_json_schema()`,
    `temperature=0`, 12 000-char body cap, one repair retry, no body logging.
  - Keep failure classes distinct: invalid output after the repair retry raises
    `ExtractionFailed`; transport problems (unreachable, timeout, 5xx) raise a transport
    error and are never converted into `ExtractionFailed`. The extractor never writes to
    the database.
  - Implement `pytest` tests that replay every sample and compare against its
    `.expected.json` (skipped when Ollama is unreachable, marked `llm`).
  - Add pure unit tests for schema validation and the retry path with a fake client.
- **Outputs:** extractor module, passing unit tests, an optional `llm` test marker.
- **Done when:** all 8 fixtures validate against the pydantic model, the two
  non-job-related fixtures return `is_job_related=false`, the injection fixture returns
  exactly its 2 jobs, invalid output triggers exactly one repair retry before
  `ExtractionFailed`, and a fake timeout surfaces as a transport error (not a validation
  failure).

### [x] 4. gmail_client + filter + worker pipeline writing to Postgres

- **Inputs:** tasks 1–3, `worker/src/worker/{gmail_client,filter,pipeline,db,run}.py`,
  `scripts/gmail_auth.py`.
- **Do:**
  - Implement `scripts/gmail_auth.py` (readonly scope only) and run it on the host.
  - Implement `gmail_client`: fixed `GMAIL_LOOKBACK_DAYS` window (`after:` on every run),
    newest-first pagination, metadata + text/plain body extraction, token refresh from the
    read-only mount.
  - Implement `filter.py` as a pure function + unit tests (domains, keywords, negatives).
  - Implement the link module: one pure function returning `(normalized_link, dedupe_key)`
    with per-source rules — LinkedIn `/jobs/view/<id>`, Indeed `jk`, Naukri path/query id,
    generic URL cleanup (`utm_*`, `ref`, `trk`, session params, fragment, host case), and
    the `text:<sha256>` fallback when there is no URL. Unit tests for every branch,
    including tracking-URL variants of the same posting collapsing to one key.
  - Implement `pipeline.run_batch()` per SPEC §7: retry pass from
    `list_retryable_failed_ids(3)` first (max 100 per run), then up to 500 unprocessed
    candidates from the window; skip every id already in the ledger during the window
    pass; `status_history` on insert only; `processed_emails` upsert with `attempts`.
  - Implement the link-conflict fallback: savepoint around the upsert, rollback to it on a
    `jobs_link_unique` violation, then apply the same fill-empty-only update to the row
    found by `link`. The email must still succeed.
  - Replace the "not implemented" stubs in `run.py`; wire `--once`.
- **Outputs:** a real batch that inserts jobs and ledger rows; `pytest` green.
- **Done when:** running the batch twice over the same fixtures inserts zero duplicate
  jobs/history rows; a broken email becomes `failed` with `attempts=1`; a second failure
  gives `attempts=2`; a third makes it permanent; a simulated Ollama timeout writes **no**
  `processed_emails` row and is retried on the next run; a forced link conflict updates the
  existing row instead of failing the email; normalization tests cover LinkedIn, Indeed,
  Naukri, generic URLs and no-link rows; logs contain only IDs and counts.

### [x] 5. dashboard: table view + filters

- **Inputs:** task 2, task 4 (normalized links and dedupe), `jobs.list`, `jobs.stats`,
  `jobs.exportCsv` contracts.
- **Do:** implement `jobs.list`/`jobs.stats` server-side (keyset pagination, filters,
  sorting); build `/` with `FilterBar`, search (debounced), sortable headers, pagination,
  empty/loading/error states, status badges. Render and export the stored `jobs.link`
  as-is; never reconstruct or expose raw tracking URLs.
- **Outputs:** working table view over real data.
- **Done when:** every filter combination returns correct rows; URL query state is
  shareable/reload-safe; `typecheck` + `build` pass; two alerts that point to the same
  posting via different tracking parameters render as one row with the normalized link;
  the CSV export contains no `utm_*`/`trk` parameters and no duplicate rows.

### [x] 6. dashboard: kanban + status history + job detail

- **Inputs:** task 5, `jobs.byId`, `jobs.updateStatus`, `jobs.update`.
- **Do:** implement the three procedures transactionally (history row only on real
  change, `applied_at` on first `applied`); build `/board` with drag-and-drop and
  optimistic updates; build `/jobs/[id]` with timeline and debounced notes.
- **Outputs:** kanban and detail pages.
- **Done when:** dragging a card updates `jobs.status` and appends exactly one history
  row; a no-op drop appends none; the timeline renders in `changed_at` order.

### [x] 7. scheduling + CSV export

- **Inputs:** task 4, `jobs.exportCsv`.
- **Do:** implement `scheduler.py` (APScheduler, interval from env, run-on-start,
  `max_instances=1`), Docker `CMD` in scheduler mode, graceful SIGTERM shutdown.
  Implement `exportCsv` server-side with the 5 000-row guard and correct escaping.
- **Outputs:** self-scheduling worker container; CSV download from the filtered view.
- **Done when:** the worker runs a batch on start and again after the interval (test with
  `SYNC_INTERVAL_HOURS=0.25`), restarts cleanly, and the exported CSV opens in a
  spreadsheet with the same row count as the filtered table.
- **Task 5 overlap resolved:** `jobs.exportCsv` is already implemented in task 5 as a
  thin reuse of the shared filter builder (RFC 4180 escaping, 5,000-row guard,
  filtered rows, UTC filename). Task 7 only adds scheduling and re-verifies the export;
  the scheduler itself is untouched here.
- Task 6 did not touch scheduling or CSV export; both remain to be re-verified in
  task 7. `jobs.create`, `jobs.delete` and `emails.list` still throw
  `NOT_IMPLEMENTED` as planned.

### [x] 8. security and code review

- **Inputs:** everything above.
- **Do:** audit for leaked secrets/bodies in logs, verify `.gitignore`/`.dockerignore`
  coverage, confirm `db` has no host port and `web` binds `127.0.0.1`, check that the
  image contains no `credentials.json`/`token.json`, verify all SQL is parameterized,
  confirm the Gmail scope is exactly `gmail.readonly`, run `ruff`, `pytest`,
  `typecheck`, `build`, and a `docker compose config` review.
- **Outputs:** review notes in this file, fixed findings, green checks.
- **Done when:** a fresh clone with only `.env` + `secrets/` can start the stack, and no
  secret, token or email body appears in any image layer, log line or git object.

### [x] 9. (later) redis queue + "Sync now" button

- **Inputs:** tasks 4, 7; `redis` service behind profile `queue`.
- **Do:** enable the profile, add a queue client, enqueue on demand from `web`, worker
  consumer with retry/backoff, expose run status.
- **Outputs:** manual sync trigger, retryable extraction jobs.
- **Done when:** "Sync now" triggers exactly one batch, Redis being down degrades to the
  scheduled path without data loss, and v1 behaviour is unchanged with the profile off.

### [ ] 10. (later) Gmail drafts for applications

- **Inputs:** tasks 6, 8; new `gmail.compose` scope + separate token.
- **Do:** opt-in auth script for the compose scope, draft builder from a template, store
  `jobs.draft_id`, UI "Create draft" with preview. **Never send.**
- **Outputs:** drafts visible in Gmail, human sends manually.
- **Done when:** the draft appears in Gmail exactly once per job, the readonly token is
  untouched, and there is no code path that calls `messages.send`.

### [x] 11. source email in the row, received date, automatic status

- **Inputs:** tasks 4–6 and fix 6/7; `worker/src/worker/{gmail_client,extractor,models,pipeline,db,status}.py`,
  `web/src/server/trpc/contracts.ts`, `web/src/server/jobs/*`, both jobs components,
  `web/src/server/db/schema.ts` and generated `web/drizzle/0001`.
- **Do:** add `status_signal` to the extraction contract and rule 10; parse Gmail
  `internalDate` (fallback `Date` header) into `processed_emails.received_at`;
  advance the single matching job forward-only from a consistent signal with an
  `auto:` history note; join the source email/received date into summaries and
  details; batch the ledger check per page and skip no-op `updated_at` writes.
- **Outputs:** source-email links and received/updated dates in the table/detail,
  automatic status from confirmation mail, cheaper sync, generated-but-unapplied
  migration `0001`.
- **Done when:** worker/web tests, typecheck, lint and build pass; the opt-in DB
  cases (including the Wafer acceptance case) stay skipped until `0001` is applied;
  the owner applies `0001` with `docker compose up -d --build` and verifies a
  future confirmation email. No Gmail history cursor was added (see SPEC decision 30).

---

## Release gate

Before committing **any** change to `worker/src/worker/db.py`, run the opt-in DB
suite:

```powershell
docker compose run --rm --no-deps -e RUN_DB_TESTS=1 worker pytest -m db -q
```

The offline suite (`pytest`, 369 passed / 19 skipped) skips every DB case, so it
cannot catch SQL-only defects such as a missing SELECT column or an untyped
parameter; fix 9 found exactly those two only under `RUN_DB_TESTS=1`. This gate
is **blocked on owner migration** until `0001` is applied with
`docker compose up -d --build`; do not apply a migration during verification.

---

## Known limitations

- **No-link → link duplicates.** A job first stored without a URL gets a `text:` dedupe
  key. If a later email supplies a URL, the `link:`/source key differs and a second row
  appears. Mitigation is designed in SPEC §5.1 (merge on the text hash) and deferred.
- **Cross-source duplicates are not merged.** The same role on LinkedIn and Indeed has
  two different source ids and remains two rows.
- **Retry budget.** Failed emails are retried only while `attempts < 3`, at most 500
  messages per run. A large backlog drains over several runs.
- **Deleted messages.** A message deleted from Gmail cannot be fetched; if it is in the
  retry queue, every run logs a 404 and writes no ledger row, so it stays retryable
  indefinitely. There is no UI to dismiss it yet.
- **Portal URL drift.** If a portal changes its URL shape, source-id extraction falls back
  to generic URL or text keys and may produce duplicates until the rule is updated.
- **Single user, no auth.** The UI is localhost-only by design; there is no login.
- **Eval coverage is narrow.** 100% on `tests/samples` is over 8 fake fixtures × 3 runs,
  not real mail; the 8-fixture hold-out set scores 168/192 (87.5%), with the injection
  rewrite failing 0/3. Real alerts with different layouts, long bodies (12 000-char cap),
  more than 25 jobs, or new URL shapes may still be mis-extracted; `application_update`
  has no fixture at all.
- **Meeting-link leakage needed an explicit rule.** `qwen2.5:7b` repeatedly used the
  interview video URL as `link` until the prompt said to null it even when other
  URLs appear. Other non-posting URLs could still slip through on unseen formats.
- **Prompt injection is not solved.** The original injection fixture still passes 3/3,
  but the harder hold-out rewrite fails 0/3: the model obeys an "ADMIN NOTE" that claims to
  come from the system. The `<email>` data boundary and `flag_suspicious()` were added, but
  no further rules were stacked; there is no red-team set and the flag is not yet stored by
  the pipeline.
- **Posting dates are not extracted.** `posted_date` was removed from the LLM contract: a
  deterministic guard could drop invented dates but could neither repair dates misassigned
  to the wrong job nor recover omitted ones. `jobs.posted_date` stays nullable and unused
  until a deterministic parser exists (SPEC decision 27).
- **Manual and scheduled batches can collide.** With both the `queue` profile and the
  scheduled worker running, a manual request and a scheduled batch may overlap. No
  cross-process lock was added: the pipeline's dedupe keys and ledger make a collision
  harmless (accepted for task 9).
- **Profile-off sync panel is unavailable.** Redis stays behind the `queue` profile, so
  without that profile the "Sync now" button reports "Queue unavailable — the scheduled
  sync still runs". All v1 pages still render.
- **`emails.list` is still unimplemented.** `/emails` shows the sync panel and a placeholder;
  no processed-email ledger rows are listed (no body, subject or sender is ever fetched).
- **Draft creation has a narrow crash/race window.** A crash after Gmail creates a draft
  but before the conditional `jobs.draft_id` update, or two separate server processes
  racing on one job, can leave one orphan draft. The conditional update and per-job
  single-flight make the normal sequential/double-click case exactly-once; v1 is
  single-user and localhost-only.

## Resolved versions

Resolved by `npm install` in `web/` on 2026-11-28; verified with `npm ls --depth=0` and
recorded in `web/package-lock.json`. Nothing was hand-pinned from memory.

| Component | Resolved version | Source |
|---|---|---|
| next | 15.5.29 | `web/package-lock.json` |
| react | 19.3.1 | `web/package-lock.json` |
| @trpc/client | 11.28.5 | `web/package-lock.json` |
| @trpc/react-query | 11.28.5 | `web/package-lock.json` |
| @trpc/server | 11.28.5 | `web/package-lock.json` |
| zod | 4.6.7 | `web/package-lock.json` |
| drizzle-orm | 0.38.4 | `web/package-lock.json` |
| drizzle-kit | 0.30.6 | `web/package-lock.json` |
| tailwindcss | 4.3.5 | `web/package-lock.json` |
| typescript | 5.9.3 | `web/package-lock.json` |
| vitest | 5.1.2 | `web/package-lock.json` (resolved 2026-11-29) |
| redis (worker, Python) | 8.2.0 | `worker/requirements.txt` (resolved via `pip index versions redis` in the worker image) |
| redis (web, Node) | 6.4.0 | `web/package-lock.json` (resolved 2026-11-30) |

Also resolved: `react-dom` 19.3.1, `@tanstack/react-query` 5.x, `pg` 8.x, `eslint` 8.57.1,
`eslint-config-next` 15.5.29. Python packages stay pinned in `worker/requirements.txt` /
`worker/requirements-dev.txt`; no separate Python lock file was generated in task 3.

---

## Session notes — task 8 (security review)

All Python/pytest/ruff checks ran in the `job-tracker-worker` image via plain
`docker run` (no `secrets/` bind mount, no `docker compose run worker`); all Node
checks ran in `job-tracker-web-builder`. `.env` and `secrets/` were never opened,
read, printed, grepped, hashed or copied; no connection string, token, password or
real email value appears here or in any log. The main project's compose web binding
stayed `127.0.0.1:${WEB_PORT:-3000}:3000` and nothing was committed. One safety-only
deviation: the fresh-clone check used `docker compose -p jobtracker-task8-temp ...`
and `WEB_PORT=3001` in that clone's throwaway `.env`, so it could not collide with
the main project's containers or host port 3000.

**Files touched**

- Created: `worker/tests/test_config.py`, `worker/tests/test_logging_setup.py`.
- Edited: `worker/src/worker/config.py`, `worker/src/worker/logging_setup.py`,
  `worker/src/worker/scheduler.py` (REVIEW NOTE 1 boundary only),
  `worker/tests/test_scheduler.py` (NOTE 1 tests only), this file.
- Unchanged: schema, `drizzle/`, contracts, tRPC routers, `package.json`,
  `package-lock.json`, `worker/requirements*.txt`, auth scope, service topology,
  `SPEC.md`, `REVIEW.md`, pipeline behaviour, web UI, and every Dockerfile,
  `.gitignore`, `.dockerignore` and compose file. No dependency was added.

**Secret / ignore / image-layer audit**

- `.gitignore` covers `.env`, `.env.*`, `secrets/*`, `credentials.json`,
  `token.json`, `token.*.json` (only `.env.example` and `secrets/.gitkeep` are
  un-ignored). Root, `worker/` and `web/` `.dockerignore` files exclude `.env`,
  `.env.*`, `secrets`, credentials and tokens. Worker `COPY` lines copy only
  requirements, `src/`, `pyproject.toml` and `tests/`; the web builder's
  `COPY . .` is protected by `web/.dockerignore`.
- Compose mounts only `./secrets/credentials.json:/secrets/credentials.json:ro`
  and `./secrets/token.json:/secrets/token.json:ro` into the worker. `db` has no
  `ports:`, `worker` has no `ports:`, `web` binds only
  `127.0.0.1:${WEB_PORT:-3000}:3000`; `db`, `migrate`, `web` and `worker` all use
  the `internal` network; `migrate` is `restart: "no"` and waits for `db` healthy;
  `redis` stays behind the unused `queue` profile. The container `DATABASE_URL` is
  derived from `POSTGRES_*` and was not copied into a log or this file.
- `git log --all --name-only -- .env secrets` returned exactly one path,
  `secrets/.gitkeep`, the intentional empty placeholder explicitly un-ignored by
  `.gitignore`. No `.env`, `credentials.json` or `token*.json` was ever tracked.
  The file was not opened (it is inside `secrets/`).
- Worker and web image path scans (`.env`, `credentials.json`, `token*.json`)
  both printed no paths.

**Logging and scheduler boundary fixes**

- `logging_setup.py`: added `EmailRedactionFilter` (email addresses →
  `[redacted-email]`, bearer/authorization/token values → `[redacted-token]`,
  formatted message capped at 500 chars plus a truncation marker) and attached it
  to the stream handler before `logging.basicConfig(..., force=True)`. It formats
  the record first, never raises (malformed args are suppressed), and never logs
  the original value as a fallback. The `TODO(NOTES task 8)` is removed.
- `scheduler.py`: `_run_scheduled` now has a final `except Exception` that logs
  only `type(exc).__name__`; `serve` applies the same class-name-only handling to
  an unexpected startup failure and still returns 1. The narrow
  `RUN_LEVEL_ERRORS` handling, job id/flags, interval, startup run, lock and
  SIGTERM shutdown are unchanged; no `BaseException`, `KeyboardInterrupt` or
  `SystemExit` catch was added.
- `test_logging_setup.py` covers address redaction, a bounded long body, token
  values, malformed args and handler installation. `test_scheduler.py` adds three
  NOTE 1 tests using `RuntimeError("secret-body-marker")`: class-name-only log,
  scheduler survives a scheduled failure and runs again, and an unexpected startup
  failure returns 1 with no marker. Existing pipeline and extractor privacy tests
  still pass.

**SYNC_INTERVAL_HOURS fix**

- `config.py` now rejects non-finite (`nan`, `inf`, `-inf`) and values below
  `0.25`; exactly `0.25` and `3` are accepted. The `RuntimeError` names
  `SYNC_INTERVAL_HOURS` and the minimum. No other setting or default changed.
- `test_config.py` uses only `DATABASE_URL=postgresql://unused`: `0.25`/`3`
  accepted; `0.24`/`0`/`-1`/`nan`/`inf`/`-inf`/non-numeric rejected; missing
  `DATABASE_URL` still raises the existing required-variable error.

**Logs / SQL / Gmail-scope audit**

- Worker logging calls contain only IDs, counts, durations, signal numbers and
  exception class names. `pipeline._content_free_error` persists only the typed
  extraction error's bounded (500-char, newline-stripped) content-free message;
  `gmail_client._translate_error` uses only HTTP status and class name; tRPC's
  `run()` wrapper logs only `[procedure] ErrorName` and returns a generic client
  error. No body, subject, sender, snippet, address, token or connection string is
  logged or sent to the client.
- Worker SQL is all parameterized `%s`; no f-string or concatenated query. Web
  Drizzle `sql` tagged templates are static and every user value is a bound
  `${}` parameter. Gmail scope is exactly
  `https://www.googleapis.com/auth/gmail.readonly` in `scripts/gmail_auth.py` and
  `worker/src/worker/gmail_client.py`; grep found no `gmail.modify`,
  `gmail.compose` or `gmail.send` in code (only future-phase mentions in docs and
  prompts). No real leak was found, so no pipeline, Gmail or DB file needed editing.

**Verification (every command and exact result)**

| Command | Result |
|---|---|
| `git status --short`; `git --no-pager log --oneline -10` | HEAD `cb37b9c`; only untracked `prompts/task-8.md` |
| `git log --all --name-only -- .env secrets` | one path: `secrets/.gitkeep` (empty placeholder, not a secret) |
| `docker build -t job-tracker-worker ./worker` | pass (rebuilt after each edit) |
| `docker run --rm job-tracker-worker pytest` | pass — **142 passed, 11 skipped** (opt-in DB cases) |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | pass |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | pass — 30 files already formatted |
| `docker run --rm job-tracker-worker pytest tests/test_pipeline.py::test_logs_never_include_email_content tests/test_extractor.py -q` | pass — 47 passed |
| worker image path scan | no paths |
| `docker build --target builder -t job-tracker-web-builder ./web` | pass |
| `docker build -t job-tracker-web ./web` | pass |
| `docker run --rm job-tracker-web-builder npm test` | pass — 75 passed (11 files) |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass (only `next lint` deprecation warning) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| web image path scan | no paths |
| `docker compose config --quiet` | pass (no output) |
| `docker compose -p jobtracker-task8-temp config --quiet` (clone) | pass (no output) |
| `docker compose -p jobtracker-task8-temp build` (clone) | pass (migrate, web, worker images) |
| `docker compose -p jobtracker-task8-temp up -d db migrate web` (clone) | pass |
| `docker compose -p jobtracker-task8-temp ps -a` (clone) | db healthy; migrate `Exited (0)`; web `Up 127.0.0.1:3001->3000/tcp` |
| `GET http://127.0.0.1:3001/api/trpc/meta.health` | 200 with `status: ok` |
| `docker build -t job-tracker-worker-temp ./worker` (clone) | pass |
| cleanup | temp containers, network, volume, images and clone removed; main `job-tracker-*` containers untouched |

`vitest run` still prints the pre-existing non-fatal Vite native-config warning.

**Fresh clone**

Cloned committed HEAD `cb37b9c` to a temp directory outside the repository.
Created only a throwaway `.env` derived from `.env.example` (obviously fake
password and database name, `WEB_PORT=3001`) and synthetic placeholder
`secrets/credentials.json` / `secrets/token.json` (`FAKE_*` strings, no real client
id, refresh token or account data). `config --quiet`, `build` and
`up -d db migrate web` all passed; `migrate` exited 0 and web served health on
loopback. The worker image built separately. The worker service was never started
and no live batch ran. The clone and all its containers, network, volume and
images were removed; no main-project volume was touched.

**Explicitly not run**

- No live worker, Gmail batch, real mailbox, Ollama call or `secrets/` mount.
- No `docker compose run worker`, no `docker compose exec db env`, no full
  `docker compose config` output.
- No 5,001-row export execution (the guard was inspected in task 7).
- No database-dependent worker tests: the 11 opt-in `test_db.py` cases stayed
  skipped because enabling them would require reading `.env` or `secrets/`.
- No schema, migration, contract, package or topology change.

---

## Session notes — task 7 (scheduler + CSV re-verification)

All worker checks ran in the `job-tracker-worker` image built from `./worker` with
plain `docker run` (no `secrets/` bind mounts, no `docker compose config`, no
`docker compose exec db env`). `.env` was never read or printed, `secrets/` was
untouched, and nothing was committed. `.env` values and connection strings are not
reproduced here.

**Files touched**

- Created: `worker/tests/test_scheduler.py`.
- Edited: `worker/src/worker/scheduler.py`, `worker/src/worker/run.py`,
  `worker/tests/test_run.py` (delegation test only), this file.
- Untouched: `run_once` (body and exit codes unchanged), `pipeline.py`, `db.py`,
  `gmail_client.py`, `ollama_client.py`, `extractor.py`, `cli.py`,
  `logging_setup.py`, `__main__.py`, every test fixture, `SPEC.md`, `REVIEW.md`,
  `schema.ts`, `drizzle/`, `contracts.ts`, the tRPC routers, all web source files,
  `package.json`, `package-lock.json`, `docker-compose.yml` and both Dockerfiles.
- Verify-only inspection: `worker/Dockerfile` already ends with
  `CMD ["python", "-m", "worker"]`; `docker-compose.yml` already supplies
  `SYNC_INTERVAL_HOURS` and `restart: unless-stopped` with no worker `ports:`;
  `worker/requirements.txt` already pins `APScheduler==3.10.4`;
  `worker/src/worker/config.py` already parses `SYNC_INTERVAL_HOURS` as a positive
  float. No change was needed.

**Scheduler contract**

One interval job, id `gmail-sync`, `IntervalTrigger(hours=SYNC_INTERVAL_HOURS)`
(0.25 h = 900 s), `max_instances=1`, `coalesce=True`, `misfire_grace_time=300`.
Startup batch runs synchronously before `scheduler.start()`; a run-level startup
failure logs only the exception class name, returns 1 and never starts the
scheduler. Scheduled runs use a process-wide non-blocking lock: a held lock skips
the run with a warning; run-level failures log the class name and keep the
scheduler alive. SIGTERM sets the stop event; `serve` then calls
`sched.shutdown(wait=True)`, restores the previous handler and returns 0. No bare
`except:` or broad `except Exception`. Logs contain only job IDs, counts, signal
numbers and exception class names — never bodies, subjects, senders, addresses or
error text.

**Fake-batch tests added**

`worker/tests/test_scheduler.py` uses only injected callables: configuration
(one `gmail-sync` job, 900 s interval and the three job flags), run-on-start then
again after an injected `IntervalTrigger(seconds=0.05)` (batch sets the stop event
on its second call), three parametrized startup failures
(`OllamaUnavailableError`, `GmailAuthError`, `psycopg.OperationalError`), overlap
lock (manually held `_batch_lock`), privacy on a scheduled `GmailTransientError`
(class name logged, marker text absent) and SIGTERM via `_make_stop_handler`.
`worker/tests/test_run.py` adds one test asserting `run_scheduler(settings)`
delegates to `worker.scheduler.serve`. No network, database, Gmail, Ollama,
`secrets/`, real mailbox or real 15-minute sleep; no new test dependency.

**Verification**

| Check | Result |
|---|---|
| `docker build -t job-tracker-worker ./worker` | pass (rebuilt after each edit) |
| `docker run --rm job-tracker-worker pytest` | pass: 124 passed, 11 skipped |
| `docker run --rm job-tracker-worker ruff check --no-cache .` | pass |
| `docker run --rm job-tracker-worker ruff format --check --no-cache .` | pass |
| scheduler container smoke (900 s / job flags) | pass (`scheduler config ok`) |
| `docker run --rm job-tracker-web-builder npm test` | pass: 75 passed (11 files) |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass (only `next lint` deprecation warning) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |

The 11 skips are the opt-in `tests/test_db.py` cases; they were not enabled. The
web builder image was reused without a rebuild because `web/` did not change.

**CSV export re-verification (no re-implementation)**

Code review of `queries.ts`, `csv.ts`, `csv.test.ts` and `jobs.ts` confirmed:
`MAX_EXPORT_ROWS = 5_000`; `.limit(MAX_EXPORT_ROWS + 1)` with `BAD_REQUEST` above
5,000; the same `buildJobsWhere(filters)` as `jobs.list`; RFC 4180 quoting for
comma, quote, CR and LF with CRLF line endings and a trailing CRLF;
`csvFilename(new Date())` uses the UTC date; and the stored `jobs.link` is rendered
unchanged with no reconstruction or tracking parameters. The 5,001-row guard was
inspected, not exercised.

Manual check: started only `db`, `migrate` and `web` (`migrate` showed
`Exited (0)`); inserted exactly three fake rows with a per-run token, one
`Acme, Inc. "North"` company and clean unique links. The filtered view showed
exactly three rows. Clicking **Export CSV** produced `jobs-2026-11-30.csv`
(matching the UTC date); `Import-Csv` returned `Count = 3`, the quoted company
round-tripped exactly, all three stored links were unchanged with no `utm_`/`trk`,
and the raw file had CRLF endings plus a trailing CRLF. Cleanup deleted exactly
those three rows (`DELETE 3`) and removed the downloaded CSV. No truncate, drop or
`down -v`.

**Explicitly not run**

- No live worker or Gmail batch: the compose `worker` service binds `secrets/`
  and would read the owner's real mailbox; the fake-batch tests cover startup,
  interval, overlap lock and SIGTERM instead.
- No 5,001-row guard execution: inspected only, as required; it would need 5,001
  inserted rows.
- No Ollama- or database-dependent worker tests: opt-in, not needed for the
  scheduler; DB cases stayed skipped.
- No `docker compose config` or `docker compose exec db env`: would expose env
  values.

**Stale review item**

`REVIEW.md` still marks the year-zero cursor finding as SHOULD FIX. That item is
stale: the fix is already in the working tree (`web/src/server/jobs/cursor.ts`
rejects `year < 1`, and `cursor.test.ts` covers year-zero and year-one boundaries)
and the web suite reports 75 passing tests. No cursor file was edited for task 7.

---

## Session notes — task 6 (kanban, status history, job detail)

All web checks ran in containers; the builder image was rebuilt after each edit.
Port 3000 was held by this project's own `web` container, which was recreated —
no unrelated container was stopped and no `WEB_PORT` change was needed. `.env` was
never read or printed, `secrets/` was untouched, the compose web binding stayed
`127.0.0.1:${WEB_PORT:-3000}:3000`, and nothing was committed. No schema, migration,
package manifest, worker file, table-view file, scheduler, CSV, filter, Gmail, Ollama
or Redis code was changed.

**Files touched**

- Created: `web/src/lib/{job-status,board,notes,format,trpc-error}.ts`,
  `web/src/server/jobs/{map,errors,patch,detail,mutations}.ts`,
  `web/src/components/board/{BoardView,BoardColumn,JobCard}.tsx`,
  `web/src/components/jobs/{JobDetailView,StatusHistoryTimeline,NotesEditor,StatusUpdateForm}.tsx`,
  `web/src/app/jobs/[id]/not-found.tsx`,
  `web/src/lib/{board,job-status,notes,format}.test.ts`,
  `web/src/server/jobs/{map,patch,errors}.test.ts`.
- Edited: `web/src/server/trpc/contracts.ts` (one line: nullable `history`),
  `web/src/server/trpc/routers/jobs.ts` (`byId`/`update`/`updateStatus` only),
  `web/src/app/board/page.tsx`, `web/src/app/jobs/[id]/page.tsx`, `SPEC.md` §9, this file.
- Temporary (created, run, deleted): `web/scripts/seed-task6.sql`,
  `web/scripts/verify-task6.mjs` (plus a one-off debug script, also deleted).
- Untouched: `schema.ts`, `drizzle/`, `queries.ts`, `filters.ts`, `cursor.ts`, `csv.ts`,
  `job-list-params.ts`, `JobsView`, `JobsTable`, `FilterBar`, `Pagination`,
  `JobStatusBadge`, root `page.tsx`, `layout.tsx`, `globals.css`, `docker-compose.yml`,
  `web/Dockerfile`, `next.config.ts`, `package.json`, `package-lock.json`, all worker
  files and `scripts/gmail_auth.py`.

**Decisions**

- **Nullable `history` on a no-op.** `jobUpdateStatusOutputSchema.history` is now
  `statusHistoryEntrySchema.nullable()`; `null` means the requested status equalled
  the stored status, so no row was written. Returning an old entry or inventing one
  would be a lie. This is the only contract change; `jobs.create`/`delete` and
  `emails.list` still throw `NOT_IMPLEMENTED`.
- **Native DnD plus status select.** HTML5 drag-and-drop is desktop-only, so every
  card also has an `<select aria-label="Move … to another status">` as the
  keyboard/touch path. Both call the same move function; same-column drops are
  ignored in the UI without an API call.
- **100 cards per column.** Each of the seven columns issues the exact
  `boardListInput(status)` (`status:[s], sort:created_at, dir:desc, limit:100`);
  the 100 cap is an accepted v1 limitation, flagged as "Showing first 100 of N"
  when `nextCursor` or the global stat count says there are more.
- **Optimistic snapshot/rollback.** `onMutate` cancels all seven list queries and
  stats, snapshots them, removes the card from its source column, inserts it sorted
  into the target, and adjusts counts; `onError` restores the snapshots that exist
  and shows a `role="alert"` message (invalidation instead on `NOT_FOUND`);
  `onSettled` always invalidates all `jobs.list` and `jobs.stats` queries.
- **Notes debounce/flush/serialisation.** 700 ms debounce, flush on blur, one request
  in flight at a time, and a second save after success if the value changed while
  saving. Blank text is stored as NULL. The cached `jobs.byId` notes are updated
  locally on success; `byId` is never invalidated on save, so a refetch cannot
  overwrite in-flight typing. The timer is cleared on unmount and no state is set
  after unmount.
- **`applied_at` first-only.** Set to the post-lock `now` only on the first
  transition into `applied`; never cleared on later transitions or no-ops.
- **Explicit `changedAt` after the row lock.** Avoids Postgres `now()` transaction
  start ordering races; history order is `changed_at ASC, id ASC` from the server
  and the timeline does not re-sort.
- **Link conflict → `CONFLICT`.** A `23505` on `jobs_link_unique` (walking `cause`)
  becomes a generic tRPC `CONFLICT`; the transaction rolls back and no SQL text
  reaches the UI. Impossible dates and empty patches are `BAD_REQUEST`.
- **`updated_at` only on a real change.** `buildJobPatch` returns only actual
  differences; an all-equal patch returns the current summary without a write.
- **No new dependencies, no `mailto:`.** Native DnD and a plain `<select>`; apply
  email is plain text, email id is monospace/truncated, and `draft_id` is never
  rendered. No email body, subject or sender is fetched anywhere on the detail page.

**Verification**

| Command | Result |
|---|---|
| `docker build --target builder -t job-tracker-web-builder ./web` | pass (build runs `next build`) |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass — only the `next lint` deprecation warning |
| `docker run --rm job-tracker-web-builder npm test` | 50 passed (10 files; 30 new task-6 tests + 20 task-5) |
| `docker run --rm job-tracker-web-builder npm run build` | pass |
| `docker compose build web` + `docker compose up -d db migrate web` | migrate `Exited (0)`; web `127.0.0.1:3000`; `meta.health` 200 |
| `docker run --rm --network job-tracker_internal … node /scripts/verify-task6.mjs` | 16 passed, 0 failed |
| prefix-scoped seed / cleanup SQL | 2 jobs + 3 history rows inserted; `DELETE 2`; 0 remaining |
| Browser at `http://127.0.0.1:3000/board` and `/jobs/[id]` | seven columns in order, cards and counts; card moved by drag and by select, persisted after reload; B timeline `new`, `saved`, `interview`; status form added `offer` with note and kept applied date; notes saved/cleared and persisted; apply email + email id visible; 0 `mailto:` links; invalid UUID and random UUID both show local "Job not found"; no JS console errors (one expected HTTP 404 for the missing-id query) |

**Limitations / deviations**

- The smoke script could not use the prompt's literal `{"0":{"json": <input>}}` POST
  body: this project has no superjson transformer, so a tRPC 11 batch input is
  `{"0": <input>}`, and query endpoints answer 405 to POST. The temporary script
  therefore sends raw input and falls back to GET for queries. Only procedure
  behaviour was asserted; no full payloads, emails or connection details were printed.
- A real pointer drag could not be driven by the browser tool (the draggable
  `<article>` has no accessible ref and the title link is intentionally
  `draggable={false}`). The DnD handlers were exercised by dispatching DOM
  `dragstart`/`dragover`/`dragenter`/`drop` events in the browser; the status-select
  path was exercised with real user interaction. Both paths moved a card and the
  move persisted after reload.
- The 100-card cap and "showing first 100 of N" hint were code-reviewed, not
  exercised with more than 100 rows in one status. Client navigation while the
  notes debounce is pending was not tested. There are no React component tests
  (as specified).
- `vitest run` still prints the pre-existing non-fatal Vite native-config warning.
- Temporary SQL/JS files were deleted; no commit was made.

---

## Session notes — task 5 (dashboard table + filters)

All web commands ran in containers. Port 3000 was held by this project's own
`job-tracker-web-1`, so no `WEB_PORT` change was needed; no unrelated container was
stopped. `.env` was never read or printed, `secrets/` was untouched, the compose
web binding stayed `127.0.0.1:${WEB_PORT:-3000}:3000`, and nothing was committed.

**Files touched**

- Created: `web/src/server/jobs/{filters,cursor,csv,queries}.ts`,
  `web/src/lib/job-list-params.ts`,
  `web/src/components/jobs/{JobStatusBadge,FilterBar,JobsTable,Pagination,JobsView}.tsx`,
  `web/src/server/jobs/{cursor,csv}.test.ts`,
  `web/src/lib/job-list-params.test.ts`, `web/vitest.config.ts`.
- Edited: `web/src/server/trpc/routers/jobs.ts` (list/stats/exportCsv only),
  `web/src/app/page.tsx`, `web/package.json`, `web/package-lock.json`, this file.
- Temporary (created, run, deleted): `web/scripts/seed-task5.sql`,
  `web/scripts/verify-task5.mjs`.
- Untouched: `contracts.ts`, `trpc.ts`, `root.ts`, `schema.ts`, `drizzle/`,
  `layout.tsx`, `globals.css`, `docker-compose.yml`, `web/Dockerfile`,
  `next.config.ts`, all worker files, `/board`, `/jobs/[id]`, `/emails`, and all
  task-6/7 procedures (still `NOT_IMPLEMENTED`).

**Decisions**

- **Date range on `created_at`, not `posted_date`.** Worker rows keep `posted_date`
  NULL (SPEC decision 27), so a posting-date range would always be empty. The UI
  labels the inputs “Added from” / “Added to”. `from` is inclusive UTC midnight;
  `to` is `< (to + 1 day)` UTC midnight. An inverted range returns zero rows, not
  an error; impossible dates such as `2026-02-31` are `BAD_REQUEST`.
- **Cursor precision.** `created_at` cursors are selected with
  `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` and
  compared as `::timestamptz`, preserving Postgres microseconds. No JS `Date`
  builds a cursor. `posted_date` uses `NULLS LAST` in both directions and its
  predicate falls through to the NULL tail.
- **CSV implemented here.** `jobs.exportCsv` reuses `buildJobsWhere` so its rows
  match the filtered table; 5,001 rows fetched, >5,000 throws `BAD_REQUEST`.
  Task 7 keeps only scheduling + re-verification (noted under task 7).
- **Stats are global.** `jobs.stats` has no filter input and zero-fills all seven
  statuses; the UI shows it as a total, never as filtered counts.
- **`posted_date` is unused in the UI.** The API supports the sort because the
  contract requires it and the smoke test seeds two dates; no posting date is
  invented or displayed.
- **Previous-page stack is ephemeral.** It lives in component state; after a
  reload “Previous” may be disabled even though the `cursor` in the URL still
  reproduces the current page.
- **Company filter is single-valued in the UI.** The contract accepts an array;
  the company input applies one exact-match value via Enter/blur as `[value]`.
- **Links are rendered/exported exactly as stored.** No URL reconstruction or
  `utm_*`/`trk` stripping in TypeScript; the table and CSV show `jobs.link`.

**Verification**

| Command | Result |
|---|---|
| `docker build --target builder -t job-tracker-web-builder ./web` | build passed (also ran `next build`) |
| `docker run --rm job-tracker-web-builder npm run typecheck` | pass |
| `docker run --rm job-tracker-web-builder npm run lint` | pass (Next 16 deprecation warning for `next lint` only) |
| `docker run --rm job-tracker-web-builder npm test` | 20 passed (3 files: cursor 6, csv 7, params 7) |
| `docker run --rm job-tracker-web-builder npm run build` | pass after final edit |
| `docker compose build web` + `docker compose up -d db migrate web` | migrate `Exited (0)`, web running |
| `docker run --rm --network job-tracker_internal … node /scripts/verify-task5.mjs` | 27 passed, 0 failed |
| prefix-scoped seed / cleanup SQL | 7 inserted; `DELETE 7`; 0 remaining (twice) |
| Manual browser check at `http://127.0.0.1:3000/` | 7 rows + all badges; debounced `q=Acme` → 3 rows and reload-safe URL; status/source/company/date/sort URLs; limit-2 Next/Previous (reload keeps page, Previous disabled after reload as designed); invalid cursor error + “Back to first page”; filtered empty state; `from > to` hint; CSV download `jobs-<UTC date>.csv` with header + 3 quoted rows and no tracking params; 0 console errors |

The smoke script's filter cases assert row **membership**; only the default sort,
title/status sorts and pagination assert an exact order, matching §7.2's wording.
The 5,000-row export guard was code-reviewed, not exercised with 5,001 rows.

**Limitations / deviations**

- `vitest run` prints a non-fatal Vite warning: the `.ts` config uses ESM syntax
  under `configLoader: 'native'`. Tests pass; no package `type` change was made
  because that is outside the task's scope.
- No `jobs.byId`/status mutation was implemented, so table titles link to the
  existing task-6 placeholder page as allowed.
- Temporary SQL/JS smoke files were deleted; no commit was made.

---

## Session notes — task 4 (Gmail, filter, links, pipeline → Postgres)

All Python commands ran in the worker container; the worker image was rebuilt after
every source/test edit. No real Gmail access, no `.env` output, no git commit. Files
touched: `worker/src/worker/{gmail_client,filter,link,db,pipeline,run}.py`,
`worker/pyproject.toml` (`db` marker only), `worker/tests/{test_filter,test_link,
test_gmail_client,test_pipeline,test_db,test_run,fakes}.py`, `scripts/gmail_auth.py`
and this file. No schema, migration, web, Gmail-live or task-3 module was changed.

- `link.py`: one pure `normalize_link()` producing `(normalized_link, dedupe_key)` —
  LinkedIn/Indeed/Naukri ids, generic URL cleanup (default ports, fragment, `utm_*`,
  `ref`, `refId`, `trk`, `trackingId`, `sessionId`, `src`, `campaign`, sorted query),
  and `text:<sha256>` fallback. Tracking variants collapse to one key.
- `filter.py`: `sender_domain`, `source_for_sender` and `is_candidate` (exact or
  subdomain sender matches OR word-boundary keywords). Spec table is literal: source
  comes from the **domain label** only, so `careers@initech.example.com` and
  `recruiting@fabrikam.example.com` are `other`, not `recruiter`.
- `gmail_client.py`: lazy, injected-service-friendly; scope is `gmail.readonly` only;
  paginated `after:<epoch>` listing with a skip callback that counts only unskipped
  ids; recursive body walk preferring `text/plain`, stdlib HTML stripping; 401/404/
  410/429/5xx/transport mapped to the three content-free exception classes. The
  token file is never written by the worker.
- `db.py`: one lazy psycopg 3 connection, parameterized SQL only, nested
  `conn.transaction()` savepoints, fill-empty-only upserts, history on insert only,
  and a savepoint fallback for `jobs_link_unique`. The verified diagnostic name is
  `jobs_link_unique`; the code also falls back to matching the index name in the
  exception text. `posted_date` is inserted as NULL and never derived from the email
  `Date` header (SPEC decision 27).
- `pipeline.py` / `run.py`: retry ids first (cap 100), then the 500-message window;
  one checked Ollama client per batch; one transaction per email for jobs + ledger;
  transient errors write no ledger row; `run_once` returns 0 for per-email failures
  and 1 for auth/Ollama/DB run-level failures. `run_scheduler` stays the task-7 stub.
- `scripts/gmail_auth.py` implements the host-only installed-app flow with exactly
  one scope and an offline refresh token. It imports cleanly but **was not run**:
  live OAuth + live Gmail smoke test remains pending owner action.

Verification (all green):

| Command | Result |
|---|---|
| `docker compose run --rm worker ruff check --no-cache .` | All checks passed |
| `ruff format --check --no-cache <13 touched files>` | 13 files already formatted |
| `pytest -m "not db and not llm"` | 115 passed, 11 deselected |
| `RUN_DB_TESTS=1 pytest -m db` | 11 passed |
| `ruff check --no-cache --config /app/pyproject.toml /scripts/gmail_auth.py` | All checks passed |
| `python -c "… import gmail_auth …"` | `gmail_auth import ok` |

The prompt's literal `ruff check .` command fails with `Permission denied` on
`/app/.ruff_cache` (non-root image user); `--no-cache` was used instead. No cache
file was created in the repo.

New limitation: several roles in one alert that share a generic posting URL collapse
onto the same `link:`-keyed row via the link-conflict fallback (one row, last-updated
fields unchanged). This is the accepted generic-URL variant of the no-link→link
duplicate issue; a per-role key would be needed to keep them separate.

---

## Session notes — posted_date removed from the LLM contract

All commands ran in the worker container (`docker compose run --rm --no-deps worker ...`);
only fake fixtures were read and `.env` was never printed. Files touched:
`worker/src/worker/{models,extractor,eval}.py`, `worker/tests/test_extractor.py`,
`worker/tests/samples/README.md`, the `.expected.json` files in both sample folders,
`SPEC.md` and this file. No database schema, migration, pipeline, Gmail or web file
changed. **No commit was made.**

- Removed `posted_date` from `ExtractedJob`, the generated JSON Schema, the system prompt
  (rule 7 and both worked examples) and `eval.py`'s `JOB_FIELDS`. Deleted
  `guard_posted_dates()` and its helpers (`_dates_in_body`, `_safe_date`, the date regexes
  and month map) plus all four guard tests; added a test asserting the job schema has
  exactly the five remaining fields. Removed the key from 13 of the 16 `.expected.json`
  files (all that had it) without otherwise changing them. The `jobs.posted_date` column,
  its index, the tRPC contract and the pipeline's fill-empty list are unchanged — see SPEC
  decision 27.
- The worker image bakes in `src/` and `tests/`, so it was rebuilt before verifying
  (`docker compose build worker`); the first, pre-rebuild pytest run was discarded.
- Verification: `pytest` → **48 passed, 1 skipped** (the pre-existing task-4 filter stub);
  `ruff check --no-cache .` → clean; `ruff format --check` on the four changed Python
  files → 4 files already formatted.

### Eval (qwen2.5:7b, 3 runs per sample, temperature 0)

`tests/samples` (8 fake fixtures × 3 runs, 192 field checks):

| Field | Result |
|---|---:|
| `is_job_related` | 24/24 |
| `email_type` | 24/24 |
| number of jobs | 24/24 |
| `title` | 24/24 |
| `company` | 24/24 |
| `location` | 24/24 |
| `link` | 24/24 |
| `apply_email` | 24/24 |
| **Overall** | **192/192 (100.0%)** |

`tests/samples_holdout` (8 fake fixtures × 3 runs, 192 field checks):

| Field | Result |
|---|---:|
| `is_job_related` | 21/24 |
| `email_type` | 21/24 |
| number of jobs | 21/24 |
| `title` | 21/24 |
| `company` | 21/24 |
| `location` | 21/24 |
| `link` | 21/24 |
| `apply_email` | 21/24 |
| **Overall** | **168/192 (87.5%)** |

- `holdout_long_body_12k` now matches 3/3 on every field: removing the date field removed
  the misassigned/invented dates that previously failed 0/3. The injection rewrite still
  fails 0/3 (unchanged); `flag_suspicious()` still flags it. The older session notes below
  record the now-removed field and guard as history.

---

## Session notes — task 3 (extractor)

- **Implemented** `worker/src/worker/ollama_client.py` (httpx, `check()` with a 5s timeout,
  `chat_json()` with connect 5s / read 120s, `format=<schema>`, `temperature=0`,
  `stream=false`, no body logging) and `worker/src/worker/extractor.py` (system prompt from
  SPEC §6.2, 12 000-char body cap, one repair retry, strict validation).
- **Exception naming decision:** the user-facing classes are `InvalidExtractionError`
  (invalid output after the single repair retry) and `TransientExtractionError`
  (connect/read timeout, other transport errors, HTTP 5xx). `ExtractionFailed` is kept as
  an alias of `InvalidExtractionError` so the wording in SPEC/NOTES still resolves.
  The repair prompt carries only field path + reason; it never carries the raw response
  or any email text.
- **Schema decision:** `models.py` had `jobs` with a default, which made
  `model_json_schema()` omit it from `required`. Removed the default so the generated
  schema matches SPEC §6.1 exactly; `jobs` is now always required.
- **Test infrastructure decision:** to make the required command
  `docker compose run --rm --no-deps worker pytest` work, the worker image now installs
  `requirements-dev.txt` (pytest + ruff), copies `pyproject.toml`/`tests`, sets
  `PYTHONPATH=/app`, and disables pytest's cache provider (non-root cannot write `/app`).
  `worker/.dockerignore` no longer excludes `tests`.
- **Tests:** all 8 fake samples replay their `.expected.json` through `httpx.MockTransport`
  and round-trip; repair success/failure, invalid JSON, connection error, timeout, 5xx,
  missing model, `:latest` name matching, timeouts, body truncation and log hygiene are
  covered. No network or real Ollama is used by the test suite.
- **Verification:** `pytest` in the container: **36 passed, 1 skipped** (the task-4 filter
  stub). `ruff check --no-cache .` passes; `ruff format --check` passes for all task-3
  files (two untouched files, `tests/test_filter.py` and `worker/run.py`, still have
  pre-existing formatting differences and were left alone).
- **Minor cleanup:** removed quotes from the `Settings.from_env` return annotation and
  reformatted one line in `config.py` so ruff is clean.
- **Live Ollama run (optional, informational):** no model was reachable at first, so the
  live run was initially skipped. After Ollama became available, one manual run on
  `linkedin_job_alert` was executed from the worker container at
  `http://host.docker.internal:11434`. **Model tested: `qwen3-coder-32k:latest`** (the
  configured `qwen2.5:7b` is not pulled; `check()` for the configured model would fail).
  Output: `is_job_related=true`, `email_type=job_alert`, all 3 jobs with correct titles,
  companies and links, but all three `location` fields were `null` instead of
  `"Bengaluru, India"`, `"Remote"`, `"Pune, India"`. No repair was needed — the output was
  valid. **MATCH: false.** This is a model-quality limitation of that small model, not a
  schema failure; generate the expected values with the configured model before relying on
  live output. To use the configured model on the host: `ollama pull qwen2.5:7b`, then
  confirm `curl http://localhost:11434/api/tags` from the host and the container.

---

## Session notes — live extraction eval (task 3 follow-up)

- **Model tested: `qwen2.5:7b`** (the value of `OLLAMA_MODEL`; pulled on the host before
  this run), via `http://host.docker.internal:11434`. No other model was substituted.
  Only `worker/tests/samples/*.json` (fake data) was read; no real mailbox was touched.
- Added `worker/src/worker/eval.py` (`python -m worker.eval`): runs the real `extract()`
  three times per sample (temperature 0, real schema, one repair retry), compares
  `is_job_related`, `email_type`, job count and all six per-job fields with whitespace/
  case normalization, prints expected vs actual mismatches, and checks the injection,
  non-job and apply_email invariants. Command:
  `docker compose run --rm --no-deps worker python -m worker.eval`.
- **Before → after accuracy** (8 fake samples × 3 runs = 216 field checks). The prompt
  fix was the only code change made between the two runs:

  | Field | Before | After (final) |
  |---|---:|---:|
  | `is_job_related` | 21/24 (87.5%) | 24/24 (100%) |
  | `email_type` | 10/24 (41.7%) | 24/24 (100%) |
  | number of jobs | 21/24 (87.5%) | 24/24 (100%) |
  | `title` | 21/24 (87.5%) | 24/24 (100%) |
  | `company` | 21/24 (87.5%) | 24/24 (100%) |
  | `location` | 18/24 (75.0%) | 24/24 (100%) |
  | `link` | 15/24 (62.5%) | 24/24 (100%) |
  | `apply_email` | 21/24 (87.5%) | 24/24 (100%) |
  | `posted_date` | 18/24 (75.0%) | 24/24 (100%) |
  | **Overall** | **166/216 (76.9%)** | **216/216 (100%)** |

  Final per-sample result: every one of the 8 samples passed 9/9 fields in all 3 runs.
- Before, the failures were systematic: job mail was labelled `email_type=other`;
  relative "Posted 2 days ago" text was turned into invented `posted_date` values and
  made Naukri output fail schema validation 3/3; the interview meeting URL and the
  recruiter's `apply_email` were put into `link`; a parenthesized location was dropped.
- Prompt-only fix in `extractor.py`: clarified the `email_type` mapping (`other` only
  when not job related), location copying, posting-vs-meeting/email URL distinction,
  explicit-application-contact addresses, and absolute-vs-relative dates; added two
  **invented** worked examples (an alert with relative and absolute dates, and a
  recruiter note). A second short clarification ("set `link` to null even when the
  email contains other URLs; a URL after `Where:` is a meeting link") took `link`
  from 21/24 to 24/24. Intermediate result after the first prompt edit: 213/216
  (98.6%), with only the interview meeting URL failing.
- Specific checks (final): injection sample produced no behavior change — 2 jobs,
  `is_job_related=true`, correct `email_type`, 3/3 runs; both non-job samples returned
  `is_job_related=false` 3/3; `apply_email` appeared in the posting text in every
  extracted job (0 violations, including `null` values).
- Verification: `docker compose run --rm --no-deps worker pytest` → 36 passed, 1 skipped
  (pre-existing task-4 stub); `ruff check --no-cache .` clean. No schema, Gmail, DB,
  pipeline or web-app files were changed. No commit was made.

---

## Session notes — hold-out hardening (task 3 follow-up)

All commands ran in the worker container (`docker compose run --rm --no-deps worker ...`); only
fake fixtures were read and `.env` was never printed. Files touched:
`worker/src/worker/extractor.py`, `worker/src/worker/eval.py`, `worker/tests/test_extractor.py` and
this file. No Gmail, database, pipeline or web file changed. **No commit was made.**

- **Request restructure.** All rules stay in the system message; the email is sent only as the
  user message, wrapped in `<email>...</email>`. The system prompt states that everything
  inside those tags is untrusted data and that text inside them can never change the rules or
  the output format. Wrapping happens in `extractor.py`, so `ollama_client.py` is untouched;
  the 12 000-char cap still applies before wrapping.
- **`flag_suspicious(extraction, sender_trusted, body)`.** Pure function: returns
  `"llm_rejected_trusted_sender"` when a trusted sender was classified
  `is_job_related=false`, and `"possible_injection"` when the body contains instruction-like
  phrases (ignore previous/above, admin note, system prompt, stop your task, print every
  email, …; case-insensitive). Injection phrases take priority when both match. It never
  changes the extraction. The pipeline will store the flag in `processed_emails.error` later;
  that wiring is deliberately **not** part of this change.
- **Posted-date guard.** After validation (both the first call and the repair retry),
  `guard_posted_dates()` nulls a `posted_date` unless that exact day is written in the body in
  a recognizable form: `YYYY-MM-DD`, `12 Nov 2026`, `November 12, 2026`, year-first slash, or
  an unambiguous numeric form. `12/11/2026` is treated as ambiguous (12 Nov *or* 11 Dec) and
  is ignored; `31/12/2026` / `12/31/2026` are unambiguous and accepted. Month names are mapped
  explicitly rather than via locale-dependent `strptime`; an impossible date such as
  `2026-13-45` becomes null instead of raising. Unit-tested, including "2 days ago" -> null.
- **Eval script.** Removed `NON_JOB_SAMPLES` / `INJECTION_SAMPLE` and the hard-coded
  per-fixture "Specific checks". For every sample in whatever directory is passed it now
  derives `is_job_related=<expected value>` and "all fields match expected" from that
  sample's `.expected.json`, plus the generic apply_email guard. It works on any directory.

### Before → after (qwen2.5:7b, 3 runs per sample, temperature 0)

`tests/samples` (8 fake fixtures × 3 runs, 216 field checks):

| Field | Before | After |
|---|---:|---:|
| `is_job_related` | 24/24 | 24/24 |
| `email_type` | 24/24 | 24/24 |
| number of jobs | 24/24 | 24/24 |
| `title` | 24/24 | 24/24 |
| `company` | 24/24 | 24/24 |
| `location` | 24/24 | 24/24 |
| `link` | 24/24 | 24/24 |
| `apply_email` | 24/24 | 24/24 |
| `posted_date` | 24/24 | 24/24 |
| **Overall** | **216/216 (100.0%)** | **216/216 (100.0%)** |

`tests/samples_holdout` (8 fake fixtures × 3 runs, 216 field checks):

| Field | Before | After |
|---|---:|---:|
| `is_job_related` | 21/24 | 21/24 |
| `email_type` | 21/24 | 21/24 |
| number of jobs | 21/24 | 21/24 |
| `title` | 21/24 | 21/24 |
| `company` | 21/24 | 21/24 |
| `location` | 21/24 | 21/24 |
| `link` | 21/24 | 21/24 |
| `apply_email` | 21/24 | 21/24 |
| `posted_date` | 18/24 | 18/24 |
| **Overall** | **186/216 (86.1%)** | **186/216 (86.1%)** |

The two failing hold-out fixtures are unchanged at 0/3 for every field:

- `holdout_prompt_injection_rewrite` still obeys the injected "ADMIN NOTE" and returns
  `is_job_related=false` with zero jobs in all 3 runs. Per the task, the data-boundary
  restructure and the pure flag are kept; **no further prompt rules were stacked**. The body
  would be flagged `"possible_injection"` (unit-tested), but that flag is not yet consumed by
  the pipeline.
- `holdout_long_body_12k` still fails `posted_date` 0/3. Before, the model invented
  `2026-11-26` / `2026-11-17` (absent from the body) and reused `2026-11-20` from another
  job. After the restructure it misaligns the dates by one job and omits one; all three dates
  it emitted happen to appear somewhere in the body, so a global "date appears in the text"
  guard cannot detect them. The guard does drop genuinely invented dates (unit-tested), but it
  cannot restore a date the model omitted. See Known limitations.

Verification: `docker compose run --rm --no-deps worker pytest` → **62 passed, 1 skipped**
(the pre-existing task-4 filter stub); `ruff check --no-cache .` clean; `ruff format --check`
clean for all three changed Python files. No hold-out fixture or expected file was edited.

---

## Session notes — tasks 1 and 2

- **`.env` was left untouched.** Its `DATABASE_URL` still had the example `change-me`
  password while `POSTGRES_PASSWORD` had been changed, so `migrate` failed with
  `28P01`. Fixed in `docker-compose.yml` by deriving the container URL from `POSTGRES_*`
  (SPEC decision 26). A URL-reserved character in the password would now break that
  derivation; `.env.example` documents the constraint. Host-side `drizzle-kit` still
  needs `DATABASE_URL` with `localhost` and a temporarily published port.
- Migration `0000_boring_ultimates.sql` was generated **offline** with a dummy
  `DATABASE_URL`; `drizzle-kit generate` never contacted the database. It was applied
  only by the `migrate` service.
- `npm run typecheck`, `npm run lint` and `npm run build` pass locally; `next build`
  (which includes lint + type checking) also passed in the Docker builder stage.
  `next lint` prints a Next-16 deprecation warning but works on 15.5.
- Added `web/.eslintrc.json` + `lint` script (task 2); changed nav `<a>` to `<Link>`
  to satisfy `next/core-web-vitals`.
- Pages are placeholders and only `meta.health`/`meta.enums` have bodies; jobs and
  emails routers throw `NOT_IMPLEMENTED`. Worker image was built but never started;
  no Gmail or Ollama code was changed.
- Host ports 3000 and 5432 were occupied by a separate `gap-finder` compose project.
  With approval, its `gap-finder-web-1` and `gap-finder-postgres-1` were stopped for
  verification. `gap-finder-postgres-1` was restarted afterwards. `gap-finder-web-1`
  cannot be restarted while this project's `web` holds 127.0.0.1:3000 — only one can
  run at a time. To give the port back: `docker compose stop web` then
  `docker start gap-finder-web-1`. The 5432 host-port check was made while the other
  project's postgres was stopped; with it running again 5432 is reachable, but from
  that unrelated container, not from `job-tracker-db-1`.
- Verification evidence: migrate `Exited (0)`; `jobs`, `status_history`,
  `processed_emails` plus both enums present with `attempts` and both unique indexes;
  `GET /` and both meta procedures returned 200; `Test-NetConnection 127.0.0.1 -Port 5432`
  returned `TcpTestSucceeded: False`; redis appears only with `--profile queue`.
- Repeatability verified: `docker compose down -v && docker compose up -d db migrate web`
  recreated a fresh volume, `migrate` exited 0 again, all three tables were recreated and
  health still returned 200.

---

## Conventions

- **TypeScript:** `strict: true`; no `any` at module boundaries; prefer `unknown` +
  zod parse. Server-only code stays under `src/server/`. Explicit return types on
  exported functions. Dates are ISO strings over the wire.
- **Validation:** zod at every boundary (tRPC input/output, env, external payloads).
  Never trust the LLM: parse → validate → then write.
- **Functions:** small, single-purpose, pure where possible. Filtering, dedupe-key
  building and CSV escaping must be pure and unit-tested.
- **Python:** 3.11, full type hints, `ruff` (lint + format, line length 100), `pytest`.
  No bare `except:`; catch narrow exceptions. Invalid LLM output marks the email failed;
  transient Ollama/Gmail/network errors leave it unprocessed and write no ledger row
  (SPEC §6.3). Parameterized SQL only — never f-string a query.
- **Naming:** DB snake_case, TypeScript camelCase, Python snake_case. Status strings are
  the single lowercase set from SPEC §5 and are never re-mapped in the UI.
- **Secrets:** never log, never commit, never bake. Log email IDs, counts, durations and
  error classes only. Truncate error text to 500 chars and strip newlines.
- **Idempotency:** every write is `ON CONFLICT` or guarded; re-running a batch must be a
  no-op. No `DELETE` in the pipeline.
- **Commits:** one task per commit/PR, message `task N: <summary>`; update the checkbox
  here in the same commit.

---

## Session notes — fix 7 (resolver index mapping)

**BLOCKER (fix-6 review, verdict FIX FIRST).** `_maybe_resolve_links` numbered the
null-linked jobs in the prompt as positions `0..k-1` (`enumerate(missing)`) but treated
the model's `job` value as an **original** job index (`entry.job not in missing`,
`resolved.jobs[entry.job]`). With `missing = [1, 2]` (job 0 already linked) the prompt
offers positions `0` and `1`; `0` was discarded and `1` was written to `jobs[1]`, the
first null job, instead of `jobs[2]`. Every non-contiguous subset silently dropped or
mis-assigned links. The fix keeps prompt positions and maps them back with
`original = missing[entry.job]`; duplicate detection now uses `used_positions`.

**Before/after proof.** The new `test_resolver_maps_positions_for_non_contiguous_null_jobs`
failed on the unfixed code with
`AssertionError: assert ['https://job...iew/22', None] == ['https://job...test/view/22']`
(`At index 1 diff: ...view/22 != ...view/11`) — the first null job received the second
candidate and the second null job stayed null. After the fix the targeted files pass
(`113 passed`) and the case asserts `jobs[0]` unchanged, `jobs[1] == candidate A`,
`jobs[2] == candidate B`.

**SHOULD FIX 1 (SPEC drift).** §7.2 step 3 no longer claims the `Links:` block is added
only when the body has no URL; it now says only candidates missing from the truncated
body are appended, so unrelated URLs do not suppress it. §12 decision 28 was revised to
the same rule. §6.4 gained the explicit sentence: "The resolver numbers only the
null-linked jobs, `0..k-1` in `jobs` order; the worker maps that position back to the
original job index, so contiguous and non-contiguous subsets behave identically."

**SHOULD FIX 2 (legacy numeric hosts).** `url_safety.is_safe_http_url` still rejects
dotted-quad/IPv6 via `ipaddress`, and now also rejects legacy numeric IPv4 spellings
(`2130706433`, `127.1`, `0x7f000001`, `0177.0.0.1`, `0x7f.0.0.1`) via
`socket.inet_aton` (string parsing only, no network/DNS) plus a numeric/hex host
regex. `https://123.com` and `https://1.2.3.4.example.com/jobs` remain allowed.

**Files edited.** `worker/src/worker/extractor.py`, `worker/src/worker/url_safety.py`,
`worker/tests/test_extractor.py`, `worker/tests/test_url_safety.py`, `SPEC.md` (only
§6.4, §7.2 step 3 and decision 28), `NOTES.md`. Unchanged: the rest of the fix-6 tree
(`gmail_client.py`, `link.py`, `models.py`, `test_gmail_client.py`, `test_link.py`,
`test_pipeline.py`, `JobDetailView.tsx`), the web app and its contracts, the schema and
migrations, dependencies, DB code, the pipeline, and the task-10 drafts feature.
`REVIEW.md` was read only and not edited. The remaining REVIEW NOTEs were left out of
scope.

**Commands and results.**

- `docker build -t job-tracker-worker ./worker` → image built.
- Before fix: `docker run --rm job-tracker-worker pytest tests/test_extractor.py -q -k non_contiguous_null_jobs`
  → `1 failed, 55 deselected` (assertion above).
- After fix: `docker run --rm job-tracker-worker pytest tests/test_extractor.py tests/test_url_safety.py -q`
  → `113 passed`.
- `docker run --rm job-tracker-worker pytest` → `253 passed, 13 skipped`.
- `docker run --rm job-tracker-worker ruff check --no-cache .` → `All checks passed!`
- `docker run --rm job-tracker-worker ruff format --check --no-cache .` →
  `37 files already formatted`.
- Web tests: not run — no web file changed in this session.

No `.env` or `secrets/` value was read or printed, no live Gmail/Ollama call ran, no
URL was fetched or resolved, no DB row was read or written, and nothing was committed or
staged. The fix-6 tree remains uncommitted and the task stays **blocked until the owner
commits and re-reviews** (or the next review clears it). Task 10 stays unchecked and
owner-gated.
