# NOTES — build log and plan

## Current status

**Planning complete.** Repository contains the specification, folder skeleton, Docker
definitions and fake test fixtures. No application logic is implemented, no migrations
have been generated, and the stack has not been run.

Next action: **Task 1 — compose + db + migrate working end to end.**

---

## Task checklist

Work strictly in this order. Each task is sized for one short session. Do not start a
task before the previous one's definition of done is met.

### [ ] 1. compose + db + migrate working end to end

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

### [ ] 2. Drizzle schema + Next.js skeleton + tRPC wiring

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

### [ ] 3. extractor module (Ollama + schema validation) with tests on samples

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

### [ ] 4. gmail_client + filter + worker pipeline writing to Postgres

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

### [ ] 5. dashboard: table view + filters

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

### [ ] 6. dashboard: kanban + status history + job detail

- **Inputs:** task 5, `jobs.byId`, `jobs.updateStatus`, `jobs.update`.
- **Do:** implement the three procedures transactionally (history row only on real
  change, `applied_at` on first `applied`); build `/board` with drag-and-drop and
  optimistic updates; build `/jobs/[id]` with timeline and debounced notes.
- **Outputs:** kanban and detail pages.
- **Done when:** dragging a card updates `jobs.status` and appends exactly one history
  row; a no-op drop appends none; the timeline renders in `changed_at` order.

### [ ] 7. scheduling + CSV export

- **Inputs:** task 4, `jobs.exportCsv`.
- **Do:** implement `scheduler.py` (APScheduler, interval from env, run-on-start,
  `max_instances=1`), Docker `CMD` in scheduler mode, graceful SIGTERM shutdown.
  Implement `exportCsv` server-side with the 5 000-row guard and correct escaping.
- **Outputs:** self-scheduling worker container; CSV download from the filtered view.
- **Done when:** the worker runs a batch on start and again after the interval (test with
  `SYNC_INTERVAL_HOURS=0.25`), restarts cleanly, and the exported CSV opens in a
  spreadsheet with the same row count as the filtered table.

### [ ] 8. security and code review

- **Inputs:** everything above.
- **Do:** audit for leaked secrets/bodies in logs, verify `.gitignore`/`.dockerignore`
  coverage, confirm `db` has no host port and `web` binds `127.0.0.1`, check that the
  image contains no `credentials.json`/`token.json`, verify all SQL is parameterized,
  confirm the Gmail scope is exactly `gmail.readonly`, run `ruff`, `pytest`,
  `typecheck`, `build`, and a `docker compose config` review.
- **Outputs:** review notes in this file, fixed findings, green checks.
- **Done when:** a fresh clone with only `.env` + `secrets/` can start the stack, and no
  secret, token or email body appears in any image layer, log line or git object.

### [ ] 9. (later) redis queue + "Sync now" button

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

## Resolved versions

Empty for now. Populate from the lockfiles (`web/package-lock.json` and the Python lock)
at scaffold time; never copy versions from memory into docs or config.

| Component | Resolved version | Source |
|---|---|---|
| _(none yet)_ | | |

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
