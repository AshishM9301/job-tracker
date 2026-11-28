# Task 4 — Gmail client, filter, link normalization, pipeline → Postgres

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Implement **only NOTES.md task 4**. Read this whole prompt, then
`SPEC.md` §0, §3, §5.1, §5.3, §6.3, §7, §8, §11 and `NOTES.md` task 4 before
editing anything.

Do not start task 5, 7 or 9. `scheduler.py` / `run_scheduler()` stay stubs.

---

## 1. Goal

The `python -m worker.run --once` path, implemented end to end and tested with
fake Gmail/extractor inputs and the real local Postgres. It must:

1. read a fixed `GMAIL_LOOKBACK_DAYS` window from Gmail (read-only),
2. retry up to 100 failed ledger rows first,
3. cheap-filter messages,
4. call the local Ollama extractor,
5. upsert normalized jobs and the `processed_emails` ledger in Postgres,
6. handle the `jobs_link_unique` conflict without failing the email,
7. log only IDs, counts, durations and error classes.

Definition of done is the `NOTES.md` task 4 bullet list. Work only on that.

---

## 2. Hard rules (non-negotiable)

### Environment

- Windows + PowerShell. Run project commands **one at a time**.
- Docker Desktop must already be running. If it is not, stop and report.
- **All Python, pytest, ruff, pip and app code run inside the `worker`
  container.** Never run `python`, `pip`, `pytest` or `ruff` on the host.
  Migrations run in the existing `migrate` container, never on the host.
- Use `docker compose run --rm ...`, not `docker compose exec worker ...`
  (the scheduler container is not the target).
- Do not run `docker compose up`, `docker compose up -d web`, or start the
  web/scheduler services. Only one-shot `run --rm` commands.
- Rebuild the worker image after every source/test edit:
  `docker compose build worker`. The image copies `src/worker` and `tests`;
  `docker compose run` will otherwise use stale code.

### Secrets and privacy (SPEC §0)

- Never open, print, copy, list or modify `.env`,
  `secrets/credentials.json` or `secrets/token.json`.
- Never run `docker compose config` (it renders `.env` values), and never run
  `env` / `printenv` inside a container that has `DATABASE_URL`.
- If `.env` is missing, stop and report. Do not create it.
- **No real Gmail access.** Do not run `scripts/gmail_auth.py`, do not start an
  OAuth flow, do not request a token, do not read the real mailbox. SPEC §0
  rule 3 forbids it in this phase.
- All Gmail tests use fake API payloads and an injected fake service. Tests
  must not read `/secrets` or touch the network.
- Never log email subjects, senders, bodies, snippets, links, tokens or
  addresses. Logs may contain: Gmail message IDs, counts, durations, error
  classes, HTTP status codes. Error strings are content-free and truncated.
- Never store bodies/subjects/senders in Postgres.

### Scope

- Do not edit `SPEC.md`, `README.md`, `docker-compose.yml`, `web/**`,
  `worker/Dockerfile`, `worker/requirements*.txt`, `.env*`, `secrets/**`, the
  task-3 fixtures under `worker/tests/samples/**`, or
  `worker/tests/{helpers,conftest}.py`.
- Do not edit task-3 modules: `extractor.py`, `ollama_client.py`, `models.py`,
  `config.py`, `logging_setup.py`, `cli.py`, `scheduler.py`.
- Do not add dependencies. `google-api-python-client`, `google-auth`,
  `google-auth-oauthlib`, `psycopg[binary]`, `httpx`, `pydantic`, `pytest`,
  `ruff` are already installed. If something is genuinely missing, stop and
  report; do not `pip install` anything.
- No `git init`, `git add` or `git commit`. Do not commit.

### Files you may edit/create

- `worker/src/worker/gmail_client.py`
- `worker/src/worker/filter.py`
- `worker/src/worker/link.py` (new)
- `worker/src/worker/db.py`
- `worker/src/worker/pipeline.py`
- `worker/src/worker/run.py`
- `worker/tests/test_filter.py` (replace the skipped test)
- `worker/tests/test_link.py` (new)
- `worker/tests/test_gmail_client.py` (new)
- `worker/tests/test_pipeline.py` (new)
- `worker/tests/test_db.py` (new)
- `worker/tests/test_run.py` (new, small)
- `worker/tests/fakes.py` (new, optional shared fakes)
- `worker/pyproject.toml` (add the `db` marker only)
- `scripts/gmail_auth.py`
- `NOTES.md`

If a change outside this list is required, **stop and report** instead of
making it.

---

## 3. Contracts to preserve

### Database

`web/src/server/db/schema.ts` and `web/drizzle/0000_boring_ultimates.sql` are
authoritative. The migration already includes `processed_emails.attempts`.

- `jobs_link_unique` and `jobs_dedupe_key_unique` are **unique indexes**.
- `jobs.link` and `jobs.dedupe_key` are `text`; `dedupe_key` is NOT NULL.
- `processed_emails.status` is the enum `ok | skipped | failed`.
- `status_history.status` is the enum `new | saved | applied | screening |
  interview | offer | rejected`.
- The worker never issues DDL and never runs migrations.
- Parameterized SQL only (`%s`); never f-string a query.

### Dedupe / normalization (SPEC §5.1)

One pure function in `link.py` returns `(normalized_link, dedupe_key)`.

| Case | `dedupe_key` |
|---|---|
| LinkedIn URL with `/jobs/view/<id>` | `linkedin:<numeric id>` |
| Indeed URL with a `jk` parameter | `indeed:<jk>` |
| Naukri job id in the path or a `jobId`-style query | `naukri:<id>` |
| Any other http(s) URL | `link:<normalized url>` |
| No usable URL | `text:<sha256>` |

Normalization:

- Only `http`/`https` URLs with a host are accepted. `mailto:`, relative
  strings and garbage become “no link”.
- LinkedIn: take the numeric id from `/jobs/view/<id>`; ignore query and
  fragment. Normalized link:
  `https://www.linkedin.com/jobs/view/<id>`.
- Indeed: take `jk`; ignore everything else. Normalized link:
  `https://www.indeed.com/viewjob?jk=<jk>`.
- Naukri: take the trailing numeric id from a
  `job-listings-…-<id>` path segment, or a `jobId`-style query parameter.
  Keep the cleaned URL as the normalized link (tracking removed, fragment
  removed); the key is `naukri:<id>`.
- Generic: lowercase scheme and host, drop default ports, drop the fragment,
  drop `utm_*`, `ref`, `refId`, `trk`, `trackingId`, `sessionId`, `src`,
  `campaign` (match parameter names case-insensitively); keep remaining query
  parameters sorted by name.
- Text hash: `sha256(lower(trim(company)) + "|" + lower(trim(title)) + "|" +
  lower(trim(coalesce(location, ''))))` hexdigest, prefixed `text:`.
- Same posting with different tracking parameters must produce one key.
- A no-link row that later gains a link can duplicate; that limitation is
  already accepted in `NOTES.md`.

### Source (derived from the sender domain, not the LLM)

Add a pure `source_for_sender(sender)` (in `filter.py`):

| Sender domain | Source |
|---|---|
| `linkedin.com` | `linkedin` |
| `naukri.com` | `naukri` |
| `indeed.com` | `indeed` |
| `glassdoor.com` | `glassdoor` |
| `wellfound.com` | `wellfound` |
| `lever.co`, `greenhouse.io`, `workday.com`, `myworkdayjobs.com`, `smartrecruiters.com` | `recruiter` |
| `gmail.com`, `googlemail.com` | `gmail` |
| domain label contains `recruit`, `talent`, `career` or `jobs` | `recruiter` |
| anything else | `other` |

Match known domains exactly or as a subdomain (`jobs.linkedin.com` matches;
`notlinkedin.com` does not). Parse `Display Name <user@host>` with
`email.utils.parseaddr`.

### Cheap filter

`is_candidate(EmailHeaders)` is pure:

- sender domain in `SENDER_DOMAINS` (exact/subdomain), **or**
- subject or body matches a keyword with word boundaries, case-insensitive:
  `job`, `jobs`, `hiring`, `application`, `interview`, `opportunity`,
  `vacancy`, `role`, `position`, `recruiter`, `offer`.
- False positives are acceptable (the LLM confirms); false negatives are not.
- The 8 samples must classify as: 6 candidates, 2 rejected
  (`newsletter_not_job_related`, `personal_email`).

### Gmail client

`GmailClient(credentials_file, token_file, *, service=None)`.

- Build the service lazily. When `service` is injected, do not read any file
  and do not touch the network.
- When building: verify the token file is readable, load it with
  `Credentials.from_authorized_user_file(token_file,
  scopes=[GMAIL_READONLY_SCOPE])`, refresh in memory if expired (never write
  the token file), and call `build("gmail", "v1", credentials=creds,
  cache_discovery=False)`.
- Missing/invalid/expired token or `RefreshError` → `GmailAuthError` with an
  actionable message mentioning `scripts/gmail_auth.py`.
- Scope is exactly `https://www.googleapis.com/auth/gmail.readonly`.
- `list_message_ids(after_epoch, limit=500, *, skip=None)`:
  - `q=f"after:{after_epoch}"`, `maxResults` up to `PAGE_SIZE` (100),
    `pageToken` pagination, newest first (the API default; do not sort).
  - Apply `skip(email_id)` per id; only count **unskipped** ids toward
    `limit`. Stop at `limit` or when the window is exhausted.
  - Handle a missing `messages` key and an empty page.
- `get_message(email_id) -> RawEmail`:
  - `users().messages().get(userId="me", id=..., format="full")`.
  - Parse `From`, `Subject`, `Date` headers case-insensitively.
  - Walk `payload.parts` recursively. Prefer `text/plain`; skip attachments
    (`filename` set) and non-text parts. If only HTML exists, strip tags with
    `html.parser` (stdlib), unescape entities and collapse whitespace.
  - Decode `body.data` as URL-safe base64 with padding.
  - Missing body → empty string.
- Error mapping:
  - 401 → `GmailAuthError` (run-level).
  - 404/410 → `GmailMessageNotFoundError` (no ledger row).
  - 429, 5xx, `httplib2`/socket/connection errors → `GmailTransientError`
    (no ledger row).
  - Any other Gmail failure → `GmailTransientError` as well; do not burn an
    email’s attempts on an API quirk.
- `close()` closes the underlying service if it was created here.
- Never log the token, body, subject, sender or link.

### Extractor interface (task 3, do not change)

`extract(body, *, client=None, settings=None) -> Extraction`:

- invalid output after one repair retry → `InvalidExtractionError`
  (alias `ExtractionFailed`);
- Ollama transport/timeout/5xx → `TransientExtractionError`;
- missing model / 4xx / broken response → `OllamaUnavailableError`
  (run-level; do not mark emails failed).
- Create **one** `OllamaClient` for the batch, call `.check()` once before
  the first email, pass `client=` to every `extract()` call, and close it in
  `finally`. Never create one client per email.

### Pipeline

`run_batch(settings, *, gmail=None, store=None, extract_fn=None)`:

- `extract_fn` is injectable so tests never touch Ollama. Default: a closure
  over one `OllamaClient`, with `.check()` before the batch. Close only the
  Gmail client, store and Ollama client that `run_batch` created itself;
  never close injected objects.
- `run_id = uuid4().hex`; `BatchReport` gains `retried: int = 0`.
- `after_epoch = int((now_utc - timedelta(days=settings.gmail_lookback_days))
  .timestamp())`.
- Retry pass: `store.list_retryable_failed_ids(3)`, sliced to the first 100
  (oldest first). Log a warning if there is a larger backlog. These count
  toward the 500 budget.
- Window pass: `remaining = 500 - len(retry_ids)`;
  `gmail.list_message_ids(after_epoch, limit=remaining,
  skip=store.is_processed)`. Do not re-fetch retry ids.
- Per email:
  - fetch; on `GmailMessageNotFoundError`/`GmailTransientError` log the ID +
    class and continue with **no** ledger row;
  - `is_candidate` false → `mark_processed(id, "skipped")`;
  - `extract_fn(raw)`:
    - `InvalidExtractionError` → `mark_processed(id, "failed", error)` with a
      content-free `<Class>: <message>` truncated to 500 chars;
    - `TransientExtractionError` → log ID + class, **no** ledger row;
    - `OllamaUnavailableError`/`GmailAuthError` → propagate (run-level);
  - `is_job_related` false → `mark_processed(id, "skipped")`;
  - otherwise, in **one transaction**:
    `upsert_jobs(id, extraction, source_for_sender(raw.sender))` then
    `mark_processed(id, "ok")`. Count inserted vs updated from the results.
- Per-email failures do not fail the run. A DB connection loss, Gmail auth
  failure or Ollama configuration failure aborts the run; the current email
  gets no ledger row, and rows committed by earlier emails remain.
- `run_once(settings)` calls `run_batch`, logs the report, returns 0; on
  `OllamaUnavailableError`, `GmailAuthError`, `GmailError` or
  `psycopg.OperationalError`, logs the error class and returns 1.
- `posted_date` has no source in the LLM contract. Leave it NULL; do not
  invent it from the email `Date` header. Record this in NOTES.
- `run_scheduler` stays the task-7 stub.

### `db.py`

`JobStore` owns one lazy psycopg 3 connection (`row_factory=dict_row`),
`close()`, a context manager and a `transaction()` context manager. Methods
do not commit a caller-owned outer transaction; nested
`conn.transaction()` calls become savepoints.

- `is_processed(email_id)`: any `processed_emails` row.
- `list_retryable_failed_ids(max_attempts)`: `status='failed' AND attempts <
  %s`, oldest `processed_at` first.
- `upsert_jobs(email_id, extraction, source)`:
  - per job, compute `(link, dedupe_key)` from `link.py`;
  - `INSERT … ON CONFLICT (dedupe_key) DO UPDATE` filling only empty
    `location`, `apply_email`, `link`, `posted_date` (always NULL) and
    `updated_at = now()`;
  - never touch `title`, `company`, `source`, `email_id`, `status`, `notes`,
    `applied_at` or `draft_id`;
  - `RETURNING id, (xmax = 0) AS inserted`;
  - insert `status_history(job_id, 'new')` only when `inserted`;
  - wrap the insert in a savepoint. On `UniqueViolation` with
    `exc.diag.constraint_name == "jobs_link_unique"` (verify this in the DB
    test; if the diagnostic is empty for the index, fall back to matching the
    index name in the exception text), roll back to the savepoint, find the
    row by the normalized `link`, apply the same fill-empty-only update, count
    it as updated. Re-raise any other constraint violation. This must never
    fail the email.
- `mark_processed(email_id, status, error=None)`:
  - validate `status` in `{ok, skipped, failed}`;
  - insert `failed` with `attempts=1`; on conflict `failed` increments
    `attempts`; `ok`/`skipped` keep the existing `attempts` and clear
    `error`; always refresh `processed_at`;
  - truncate `error` to 500 chars, strip CR/LF; never include body content.
- Never call `mark_processed` for transient Ollama/Gmail/network errors.

### `scripts/gmail_auth.py`

Implement the one-time host OAuth helper, but **do not run it**:

- exactly one scope: `https://www.googleapis.com/auth/gmail.readonly`;
- `InstalledAppFlow.from_client_secrets_file(credentials,
  scopes=[GMAIL_READONLY_SCOPE])`;
- `flow.run_local_server(port=0, access_type="offline", prompt="consent")`
  so a refresh token is issued;
- write `secrets/token.json` with `creds.to_json()`; best-effort
  `chmod 0o600`; create the parent directory if needed;
- clear errors if `credentials.json` is missing; never print token contents;
- no `gmail.compose`, no second token.

This is a deliberate deviation from the “run it on the host” line in NOTES:
this session has no real credentials and must not read the real mailbox.
Record “live OAuth + live Gmail smoke test pending owner action” in NOTES.

---

## 4. Numbered steps

1. **`link.py`** — implement the pure normalization/dedupe function plus
   small private helpers. Add `test_link.py` with parametrized cases for
   LinkedIn (with/without tracking), Indeed (`jk` plus extra params), Naukri
   (path id and `jobId` query), generic URL cleanup, host/default-port
   normalization, invalid/`mailto:` URLs, and the text-hash fallback
   (case/whitespace/location variants).
2. **`filter.py`** — implement `sender_domain`, `source_for_sender`,
   `is_candidate`. Replace the skipped `test_filter_classifies_samples` with
   real assertions (6 true / 2 false), plus subdomain, display-name,
   keyword-in-body, and `notlinkedin.com` negative cases. Assert the source
   mapping for the samples and for `gmail.com`.
3. **`gmail_client.py`** — implement the exceptions, lazy service build,
   paginated list with the `skip` callback, full-message fetch, header/body
   extraction and error mapping. Add `test_gmail_client.py` with a small fake
   service (not a MagicMock chain) covering two-page pagination, the skip
   callback and limit counting, multipart/alternative, nested
   multipart/mixed, HTML-only stripping, missing body, header parsing, and
   404/429/500/401 mapping. Use `tmp_path` dummy files only; never `/secrets`.
4. **`scripts/gmail_auth.py`** — implement per the contract above. Do not run
   it. Verify syntax/imports with the mounted-script check below.
5. **`db.py`** — implement `JobStore` per the contract. Keep every query
   parameterized. Add `test_db.py` (marker `db`, guarded by
   `RUN_DB_TESTS=1`) covering:
   - `failed` three times → `attempts` 1, 2, 3; retryable at 1 and 2, not 3;
   - `ok`/`skipped` do not increment attempts; a retry success keeps attempts
     and clears `error`;
   - `upsert_jobs` twice → one job, one history row, second result updated;
   - user-owned fields (`status`, `notes`, `applied_at`, `draft_id`) are
     never overwritten; empty `location`/`apply_email` are filled; to test
     the `link` fill, seed a row with the same `dedupe_key` but `link=NULL`
     via test-only SQL, then upsert a job that produces that key and a link;
   - forced link conflict: insert a row with the target `link` and a
     deliberately different `dedupe_key` using test-only SQL, then upsert a
     job with that link → one row, updated, no exception;
   - `list_retryable_failed_ids` ordering/filtering.
6. **`pipeline.py`** — implement `run_batch` and the report. Add
   `test_pipeline.py` with fake Gmail, fake store and fake `extract_fn`:
   retry-first ordering, 100-retry cap, 500 total budget, ledger skip,
   filter skip, LLM skip, invalid → failed, transient → no ledger call,
   Gmail 404/transient → no ledger call, auth error propagates, report counts,
   and a `caplog` assertion that sentinel subjects/bodies/senders never appear.
7. **`run.py`** — replace `run_once` with the real call and exit-code
   mapping. Keep `run_scheduler` as the task-7 stub. Add a small
   `test_run.py` monkeypatching `run_batch` for 0/1 exit codes.
8. **DB end-to-end tests** — in `test_db.py` (or a separate module), use the
   real `JobStore` plus fake Gmail/extractor to prove the task-4 DoD:
   - run the same batch twice → one job, one history row, second run
     `fetched=0` (ledger skip);
   - invalid extraction three times → attempts 1/2/3, then permanent;
   - `TransientExtractionError` → no ledger row, and the next run tries again;
   - forced link conflict → the email still gets `ok`.
   Use a unique `task4-<uuid>-` prefix for every email ID/link and delete only
   rows with that prefix in a `finally`. Never `TRUNCATE`, `DROP` or delete
   rows outside the prefix. Do not print `DATABASE_URL`.
9. **Rebuild and run all checks** (commands below). Fix failures in the
   allowed files only. Do not reformat unrelated task-3 files.
10. **Update `NOTES.md`** — check task 4 `[x]`, update “Current status” to
    “Tasks 1–4 complete, next task 5”, add the pending live-Gmail note, the
    `posted_date` NULL note, and any new limitation discovered (for example,
    a generic URL shared by several roles merging via the link fallback).
    Do not commit.

---

## 5. Commands / tests to run

Run from `E:\projects\endev\job-tracker` in PowerShell, one at a time.
Rebuild after every edit to `worker/src/worker` or `worker/tests`.

```powershell
docker compose build worker
```

```powershell
docker compose run --rm worker ruff check .
```

```powershell
docker compose run --rm worker ruff format --check worker/link.py worker/filter.py worker/gmail_client.py worker/db.py worker/pipeline.py worker/run.py tests/test_filter.py tests/test_link.py tests/test_gmail_client.py tests/test_pipeline.py tests/test_db.py tests/test_run.py
```

(Inside the image the package is at `/app/worker`, not `/app/src/worker`.
If you create the optional `tests/fakes.py`, add it to this command.)

```powershell
docker compose run --rm worker pytest -m "not db and not llm"
```

```powershell
docker compose run --rm -e RUN_DB_TESTS=1 worker pytest -m db
```

```powershell
docker compose run --rm -v "${PWD}/scripts:/scripts:ro" worker ruff check --config /app/pyproject.toml /scripts/gmail_auth.py
```

```powershell
docker compose run --rm -v "${PWD}/scripts:/scripts:ro" worker python -c "import sys; sys.path.insert(0, '/scripts'); import gmail_auth; print('gmail_auth import ok')"
```

Notes:

- `docker compose run` starts `db` and the one-shot `migrate` automatically.
  Do not publish the DB port or run migrations on the host.
- `pytest -m "not db and not llm"` must pass with no network and no Ollama.
- The `db` tests are opt-in via `RUN_DB_TESTS=1`; without it they skip.
- If `ruff format --check` flags a file you touched, run
  `docker compose run --rm worker ruff format <that file>` and re-check.
- Do not run the full stack, the scheduler, `docker compose config`, or
  `scripts/gmail_auth.py`.

---

## 6. Done criteria (report each one)

1. `test_link.py` covers LinkedIn, Indeed, Naukri, generic URLs and the
   no-link text hash, including tracking variants collapsing to one key.
2. `test_filter.py` classifies the 8 samples as 6 candidates / 2 rejected and
   covers source mapping.
3. `test_gmail_client.py` passes with a fake service, pagination/skip, body
   extraction and error mapping; no real credentials or network.
4. Pipeline unit tests prove retry-first ordering, the 100/500 caps, ledger
   skip, filter/LLM skip, invalid → failed, transient → no ledger row, and
   content-free logs.
5. DB tests prove double-run idempotency (one job/history row), attempts
   1/2/3, transient retry with no row, forced link conflict recovery, and
   fill-empty-only updates.
6. `scripts/gmail_auth.py` imports cleanly and is not executed; live OAuth is
   recorded as pending owner action.
7. `run.py --once` calls the real batch; exit 0 on success (even with
   per-email failures), 1 on run-level failure.
8. `ruff check`, `ruff format --check` on touched files, unit pytest and DB
   pytest are green.
9. `NOTES.md` is updated (task 4 checked, status, limitations) and nothing is
   committed.

If any check cannot be run, say exactly which and why. Do not claim it passed.

---

## 7. Final report format

Reply with exactly this shape, then a line containing only `STOP`:

```md
## Task 4 report
- Status: complete | blocked
- Files changed: <list>
- Implemented: <2–4 bullets>
- Checks: <command → pass/fail, test counts>
- Done criteria: <1–9 → pass/fail, one line each or “all pass”>
- Deviations / gaps: <live Gmail auth not run; posted_date NULL; ...>
- NOTES.md: task 4 checked, status + limitations updated
- Not done: task 5+ untouched; no commit
STOP
```

Do not add anything after `STOP`.
