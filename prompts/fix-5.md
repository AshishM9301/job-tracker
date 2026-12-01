# Fix 5 — HTML-only mail loses its links (Naukri jobs arrive with `link NULL`)

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `SPEC.md` §5.1, §6 (prompt rules), §7.2 and
§12, `worker/src/worker/gmail_client.py`, `worker/src/worker/extractor.py` (prompt
rules only), `worker/src/worker/link.py`, `worker/tests/test_gmail_client.py` and
`NOTES.md` (Current status) before editing anything.

## Baseline

- `git status` is clean. `git --no-pager log --oneline -10` shows HEAD `ff64870`
  ("fix(db): enable autocommit for worker database connections to ensure job
  persistence"). Tasks 1–9 are committed; fix 4 is committed.
- `REVIEW.md` (review of fix 4) has **no BLOCKER and no open SHOULD FIX** — only
  optional NOTEs. Nothing is blocked by the review.
- Task 10 is the only unchecked `NOTES.md` task, but it is already implemented and
  committed (`d1c5259`); its checkbox stays open only for the owner's live Gmail
  verification. **Do not redo task 10 and do not touch the drafts feature.**
- Do not "fix" any `REVIEW.md` NOTE. This session fixes exactly one defect, described
  below.

## Symptom and live evidence (already gathered; do not repeat destructively)

The user reports that jobs imported from Naukri have no link. Querying the running
database (read-only) shows:

| source | jobs | with link | link NULL |
|---|---|---|---|
| naukri | 11 | 0 | **11** |
| indeed | 10 | 10 | 0 |
| wellfound | 5 | 5 | 0 |
| linkedin | 4 | 3 | 1 |
| other | 1 | 0 | 1 |

All 11 Naukri rows come from **one** email (`1a230a2d3b9f7965`, ledger status `ok`),
every one has `link IS NULL` and a `dedupe_key` starting with `text:` (the
company/title/location hash used when there is no usable URL). The two other NULL links
are one-off missing URLs in otherwise linked emails, not a digest-wide loss.

## Root cause (state this in NOTES.md)

`worker/src/worker/gmail_client.py` converts HTML to text with `_HTMLText`, whose
`handle_starttag` only tracks `<script>/<style>/<head>`; **it ignores `href`
completely**. `get_message` uses `body = plain[0] if plain else _strip_html(markup[0])`,
so for an HTML-only message (or one whose `text/plain` part is a stub without URLs) the
extractor receives titles, companies and locations but **no URL at all**. The extractor
prompt rule 5 then correctly returns `link: null`, and `normalize_link(None, …)` stores
`link = NULL` with a `text:` dedupe key.

`worker/src/worker/link.py` is **not** at fault: it already handles Naukri path ids
(`job-listings-…-<id>`) and `jobId` query parameters. The URL simply never reaches it.

## Goal

Links that exist as `<a href>` targets in the HTML part of an email must reach the
extractor, so HTML-only alerts (Naukri and any other sender) produce `link` values.
Plain-text bodies that already contain URLs must behave exactly as they do today.
No privacy, storage, schema, dependency or pipeline change.

## Scope — files that may be edited

- `worker/src/worker/gmail_client.py` — HTML-to-text link handling and the
  plain/HTML body selection in `get_message`.
- `worker/tests/test_gmail_client.py` — new offline tests (fake service only).
- `SPEC.md` — only §7.2 step 3 (body extraction) and one new numbered entry in §12
  recording the href-preservation decision. No other section.
- `NOTES.md`

Verify only; do not edit unless a real defect blocks this fix, in which case stop and
report:

- `worker/src/worker/{extractor,pipeline,db,filter,link,models,run,cli,consumer,scheduler,ollama_client,logging_setup}.py`
- `worker/tests/**` other than `test_gmail_client.py`; `worker/tests/samples/**`
- `worker/requirements*.txt`, `worker/Dockerfile`, `worker/pyproject.toml`
- `web/**`, `docker-compose.yml`, `docker-compose.drafts.yml`, both Dockerfiles, both
  `.dockerignore` files, `.gitignore`, `scripts/**`, `secrets/**`, `.env`
- `web/drizzle/**`, `web/src/server/db/schema.ts`
- `REVIEW.md`, `prompts/**`

## Hard rules

- **Stdlib only.** No new dependency; keep using `html.parser.HTMLParser`.
- **Do not change the extractor prompt** (rule 5 stays). This fix only supplies the
  URLs the email actually contains.
- **Do not change `link.py`**, the pipeline, the DB, retries, lookback, filtering or the
  schema/migrations. Do not run migrations. Do not write, update or delete any row.
- **Privacy.** Bodies and URLs stay in memory only; never log, store, return or print a
  URL, body, subject, sender or address. Never open, read, print, grep or list `.env`
  or `secrets/`, and never run an auth helper.
- **No live calls.** No Gmail API, no Ollama, no `worker`/`queue-worker` compose
  service, no real batch.
- **No commit.** Do not `git add`, `git commit` or amend. Do not edit `REVIEW.md`.

## Design (follow this)

1. Extend `_HTMLText` so `<a href="…">` contributes its target to the visible text:
   - accept only `http://` and `https://` (case-insensitive), after `.strip()`;
   - skip `mailto:`, `tel:`, `javascript:`, `data:`, fragments (`#…`) and relative
     URLs (no scheme/host);
   - dedupe exactly, cap at **200** links per message and **2 000** characters per
     URL (drop the excess silently);
   - ignore anchors inside `<script>/<style>/<head>` (respect the existing depth
     counter);
   - keep the visible anchor text as today, so the body reads naturally
     (e.g. `Apply https://www.naukri.com/job-listings-…-10000001`).
2. In `get_message`, keep the existing preference for `text/plain`. If the chosen body
   contains **no** `http://` and no `https://`, and the collected HTML parts contain
   link targets, append one block:

   ```text
   <body>

   Links:
   <url 1>
   <url 2>
   ```

   Do not append when the body already contains a URL (no duplication for
   Indeed/LinkedIn/Wellfound mail). Do not append when there are no links.
3. Keep the text handed to the extractor within its existing window: cap the prose so
   the final body is at most **12 000** characters (`extractor.MAX_BODY_CHARS`). Do not
   import `extractor` into `gmail_client`; define a local `MAX_BODY_CHARS = 12_000`
   with a comment that it mirrors `extractor.MAX_BODY_CHARS`, and make sure the
   `Links:` block is never the part that gets cut.
4. Keep `RawEmail` and the header parsing unchanged. No truncation or reordering of
   `plain[0]` beyond the cap in step 3.
5. Complexity: one extra pass over `attrs`; no regex over the whole body, no network,
   no new module.

## Tests to add (`worker/tests/test_gmail_client.py`, fake service only)

Use the existing `_part` / `_message` / `_client` helpers.

1. `test_html_only_body_keeps_anchor_targets` — `text/html` with
   `<a href="https://www.naukri.com/job-listings-data-analyst-acme-10000001">Apply</a>`
   and a `<a href="mailto:jobs@example.com">` anchor. Assert the body contains the
   Naukri URL and `Apply`, contains no `mailto:`, and that a second `javascript:` /
   `#top` / relative anchor is absent.
2. `test_html_links_are_deduped_and_capped` — the same href twice yields one
   occurrence; more than 200 distinct hrefs truncate to 200 (build the HTML in the
   test; keep it fast).
3. `test_stub_plain_body_gains_html_links` — `text/plain` with
   `View this alert in your browser.` plus a `text/html` part carrying the Naukri
   href. Assert the body keeps the plain text **and** contains the URL.
4. `test_plain_body_with_urls_is_unchanged` — `text/plain` containing an `https://`
   URL plus an HTML part; assert `raw.body == plain_text` exactly (no `Links:` block).
5. `test_naukri_url_from_html_normalizes` — take the body from test 1, extract the
   URL, and run `worker.link.normalize_link(url, "Data Analyst", "Acme", "Hyderabad")`;
   assert `("https://www.naukri.com/job-listings-data-analyst-acme-10000001",
   "naukri:10000001")`. Add the `job-listings?jobId=778899&trk=mail` variant and assert
   `naukri:778899`.

Test 1 must **fail on the current code** (the href is dropped) and pass after the fix;
record that before/after result in `NOTES.md`.

## Numbered steps

1. **Baseline (read-only).** Run `git status` and
   `git --no-pager log --oneline -10`. Read the files listed at the top and
   `worker/tests/fakes.py`.
2. **Prove the defect.** Add test 1 first, run the Gmail client tests, and confirm it
   fails because the URL is missing. Keep the failure (assertion only) for NOTES.
3. **Implement** the href capture, the `Links:` fallback and the 12 000-char cap per
   §Design. Keep `_strip_html` output for anchor-free HTML byte-identical to today
   (`Hello &amp; welcome` → `Hello & welcome`).
4. **Add tests 2–5** and make the whole Gmail client test file pass.
5. **Full offline suite + linters** per §Tests. Fix real failures only.
6. **Docs.** Update `SPEC.md` §7.2 step 3 to say HTML stripping keeps `http(s)` anchor
   targets (capped, deduped) and is used only as a fallback when the plain part has no
   URL; add one §12 decision entry (next number) describing the change and the caps.
7. **NOTES.md** per §NOTES, then report and end with `STOP`. Do not commit.

## Tests to run (Windows PowerShell, from the repo root)

All Python runs in the worker image; never host Python:

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest tests/test_gmail_client.py -q
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Baseline for the full suite: **173 passed, 13 skipped**. The opt-in DB cases stay
skipped. No DB test is required (no DB, schema or pipeline change).

Explicitly **not** run:

- No real Gmail or Ollama call, no `worker`/`queue-worker` service, no batch, no auth
  helper, no `secrets/` or `.env` access.
- No web checks (no web change), no migrations, no `docker compose down`, no SQL that
  writes or deletes rows.
- No live Naukri verification: the mailbox is never read in this session, so the fix is
  proven by the offline tests only.

## Stale rows and live verification (record, do not act)

- The 11 existing Naukri rows keep `link NULL`. The source email is already in
  `processed_emails` with status `ok`, so the next sync will **skip** it
  (`is_processed`); the fix changes future emails, not those rows.
- `SPEC.md` §5.1 already records the accepted limitation: a job first seen without a
  link (`text:` key) and later seen with one (`naukri:<id>` key) becomes two rows. If
  the owner ever re-processes that email, they get 11 new linked rows next to the 11
  old link-less ones. **This session must not delete or merge anything**; note it in
  `NOTES.md` as the owner's decision.
- Live proof needs a *future* Naukri alert; state that plainly instead of claiming one.

## Update NOTES.md, do not commit

Add a `## Session notes — fix 5 (HTML links preserved)` section with:

- the live evidence table from this prompt and the root cause in two or three
  sentences;
- the before/after result of test 1;
- the files edited and confirmation that `extractor.py` (prompt rules), `link.py`,
  `pipeline.py`, `db.py`, the schema, migrations, dependencies, the web app and the
  task-10 drafts feature are unchanged;
- every command and exact result (targeted tests, full suite, ruff check, format);
- the caps (200 links, 2 000 chars per URL, 12 000-char body window) and the
  plain-preferred behaviour;
- confirmation that no `.env`/`secrets/` value was read or printed, no live Gmail or
  Ollama call ran, no row was written or deleted, and nothing was committed;
- the stale-row note and the fact that live verification needs a future Naukri email.

Update "Current status": fix 5 applied; tasks 1–9 complete; task 10 implemented but
unchecked pending live owner verification. Do not edit `REVIEW.md`, do not commit.

## Report format

Reply with exactly this shape, short and factual:

```text
Fix 5 complete (HTML links preserved).

Root cause: <one line>
Fix: <one line>

Files:
- edited: <paths>

Verification:
- link test before fix: <failed — URL missing from body>
- gmail client tests: <N passed>
- full offline suite: <N passed, N skipped>
- ruff check: <pass/fail>
- ruff format --check: <pass/fail>
- link.py / extractor prompt / pipeline / db unchanged: <yes/no>

NOTES.md: updated, not committed.
Existing 11 Naukri rows: unchanged, still link-less (owner decision).
Live verification: not run — needs a future Naukri alert.
Task 10 checkbox: unchanged (unchecked).
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Never include
`.env` values, tokens, email bodies, subjects, addresses or long logs.

STOP
