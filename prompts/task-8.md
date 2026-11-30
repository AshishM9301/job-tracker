# Task 8 — security and code review

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Implement **only NOTES.md task 8**. Read this whole prompt, then
`SPEC.md` §0, §4, §7.1–§7.3, §8, §9, §11 and §12, `NOTES.md` task 8,
Known limitations and Conventions, and `REVIEW.md` before editing anything.

Current state: tasks 1–7 are complete and committed; HEAD is `cb37b9c` with a
clean working tree. `REVIEW.md` has **no open BLOCKER and no open SHOULD FIX**.
Its NOTE 1 (unexpected scheduler exceptions) and NOTE 2
(`SYNC_INTERVAL_HOURS` validation) are inputs to this task, not blockers. Task 8
is **not blocked**. Do not start task 9 or 10; Redis, "Sync now" and Gmail
drafts remain later work.

---

## 1. Goal

Perform the task 8 security and code review for the whole v1 stack. Fix the
confirmed security findings, record the audit evidence, and leave every check
green.

Done when:

1. `SYNC_INTERVAL_HOURS` is finite and at least `0.25` (SPEC §11), with tests.
2. Logging has a defence-in-depth redaction filter, and unexpected scheduler /
   startup exceptions cannot leak exception text or email content.
3. No secret, token, password or email body appears in an image layer, a log
   line or a git object.
4. The Gmail scope is exactly `gmail.readonly`; the database has no host port;
   the web UI is bound to `127.0.0.1`; all SQL is parameterized.
5. A fresh clone with only a throwaway `.env` and **fake** placeholder
   `secrets/` builds and starts `db`, `migrate` and `web`; the worker image also
   builds. Do not use the owner's real secrets for this check.
6. Worker and web tests, ruff, typecheck, lint and production build pass.
7. `NOTES.md` is updated and nothing is committed.

---

## 2. Hard rules (non-negotiable)

- **Scope.** Only the files in §3. If a confirmed security defect requires an
  edit outside that list, stop and report instead of expanding the task.
- **Secrets.** Never open, read, copy, print, grep, hash or echo `.env` or the
  repository's `secrets/` directory. Never run `Get-Content .env`, `cat .env`,
  `docker compose config` (without `--quiet`), or
  `docker compose exec db env`. Never paste a connection string, password,
  token or real credential into `NOTES.md`, a log, a test or the report.
  `docker compose config --quiet` is allowed because it validates without
  printing values.
- **No live Gmail, no live Ollama, no real mailbox.** Do not start the worker
  compose service and do not run a real batch. Use fakes and unit tests only.
  Live Gmail OAuth remains pending owner action.
- **Containers only.** Run every application command in a project container.
  All Python/pytest/ruff/psql checks run in the worker image or the database
  container; all Node/npm/tsc/vitest checks run in the `job-tracker-web-builder`
  image. Never run host Python, host Node, `pip`, `pytest`, `ruff`, `npm`,
  `npx`, `tsc`, `vitest` or `psql`.
- **Do not use `docker compose run worker`.** It mounts `secrets/`. Use plain
  `docker run` for worker tests, exactly as task 7 did.
- **No schema, migration, contract, package or topology change.** Do not edit
  `schema.ts`, `drizzle/`, `contracts.ts`, tRPC routers, `package.json`,
  `package-lock.json`, `worker/requirements*.txt`, `SPEC.md` or `REVIEW.md`.
  Do not add a dependency.
- **Privacy.** Logs may contain message IDs, counts, durations, signal numbers
  and exception class names only. Never log bodies, subjects, senders, snippets,
  email addresses or arbitrary exception/error text.
- **Preserve the binding.** The compose web mapping stays
  `127.0.0.1:${WEB_PORT:-3000}:3000`, and `db` and `worker` keep no published
  ports.
- **No commits.** Leave everything uncommitted. Do not `git add` or
  `git commit`.

---

## 3. Scope — files that may be edited

Create:

- `worker/tests/test_config.py`
- `worker/tests/test_logging_setup.py`

Edit:

- `worker/src/worker/config.py`
- `worker/src/worker/logging_setup.py`
- `worker/src/worker/scheduler.py` (only for the REVIEW NOTE 1 boundary fix)
- `worker/tests/test_scheduler.py` (only for the NOTE 1 tests)
- `NOTES.md`

Only if a confirmed security finding requires it, make the smallest possible
edit and record the reason:

- `.gitignore`, `.dockerignore`, `worker/.dockerignore`, `web/.dockerignore`
- `docker-compose.yml`, `worker/Dockerfile`, `web/Dockerfile`
- `worker/src/worker/pipeline.py`, `worker/src/worker/gmail_client.py`,
  `worker/src/worker/db.py`

Verify only; do not edit unless a real defect is found:

- `scripts/gmail_auth.py`
- `worker/src/worker/{run,cli,extractor,ollama_client,filter,link,models}.py`
- `web/src/server/jobs/*.ts`, `web/src/server/db/*.ts`,
  `web/src/server/trpc/**/*.ts`
- `README.md`, `.env.example`
- existing worker and web tests and fake fixtures

Do **not** edit any worker pipeline behaviour, web UI, schema, migration,
contract, package manifest, `SPEC.md` or `REVIEW.md` for this task.

---

## 4. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- Start by running, read-only:

  ```powershell
  git status --short
  git --no-pager log --oneline -10
  ```

- Build and use the check images:

  ```powershell
  docker build -t job-tracker-worker ./worker
  docker build --target builder -t job-tracker-web-builder ./web
  docker build -t job-tracker-web ./web
  ```

- Run Python checks only in the worker image:

  ```powershell
  docker run --rm job-tracker-worker pytest
  docker run --rm job-tracker-worker ruff check --no-cache .
  docker run --rm job-tracker-worker ruff format --check --no-cache .
  ```

  `--no-cache` is required because the image runs as a non-root user.

- Run web checks only in the builder image:

  ```powershell
  docker run --rm job-tracker-web-builder npm test
  docker run --rm job-tracker-web-builder npm run typecheck
  docker run --rm job-tracker-web-builder npm run lint
  docker run --rm job-tracker-web-builder npm run build
  ```

- If you need Postgres or the running web app, use only:

  ```powershell
  docker compose up -d db migrate web
  docker compose ps -a migrate
  ```

  Do not start the `worker` service. Do not run `docker compose down -v`.
  Leave unrelated containers alone. If port 3000 is held by another project,
  set `$env:WEB_PORT=3001` for this session.

- Never run `docker compose config` without `--quiet`; it prints resolved
  environment values.

---

## 5. Numbered steps

### Step 1 — establish the baseline

Read `SPEC.md` §0, §4, §7, §8, §9, §11 and §12; `NOTES.md` task 8, Known
limitations and Conventions; and `REVIEW.md`. Run the two read-only git commands
from §4. Confirm the current tree is clean and does not already contain task 8
changes.

### Step 2 — audit secrets, ignores and git history

Inspect these files without reading `.env` or `secrets/`:

- `.gitignore`
- root `.dockerignore`
- `worker/.dockerignore`
- `web/.dockerignore`
- `worker/Dockerfile`
- `web/Dockerfile`
- `docker-compose.yml`

Confirm:

- `.env`, `.env.*`, `secrets/*`, `credentials.json`, `token.json` and
  `token.*.json` are gitignored.
- The root, worker and web build contexts exclude `.env`, `secrets`, credentials
  and tokens.
- The worker `COPY` lines do not copy `.env` or `secrets/`; the web `COPY . .`
  is protected by `web/.dockerignore`.
- The compose worker mounts only
  `./secrets/credentials.json:/secrets/credentials.json:ro` and
  `./secrets/token.json:/secrets/token.json:ro`.

Check git history for tracked secret paths without printing contents:

```powershell
git log --all --name-only -- .env secrets
```

If any historical path appears, stop and report the path only. Do not print,
open or restore the file.

### Step 3 — audit image layers

Build the worker image and the web runtime image. For each image, list only
pathnames and assert that no `.env`, `credentials.json`, `token.json` or
`secrets/` file is present. Example shape:

```powershell
docker run --rm --entrypoint sh job-tracker-worker -c "find /app /secrets -maxdepth 3 \( -name '.env' -o -name 'credentials.json' -o -name 'token*.json' \) -print 2>/dev/null || true"
docker run --rm --entrypoint sh job-tracker-web -c "find /app \( -name '.env' -o -name 'credentials.json' -o -name 'token*.json' \) -print 2>/dev/null || true"
```

Print only paths. If a file is found, do not print its contents; stop and
report the image and path.

### Step 4 — audit logging and fix the redaction gap

`worker/src/worker/logging_setup.py` has an explicit
`TODO(NOTES task 8): add a logging filter...`. Fix it.

Add a small logging filter (for example `EmailRedactionFilter`) and attach it to
the stream handler before `logging.basicConfig(..., force=True)` installs it.
It must:

- replace anything that looks like an email address with a stable marker such
  as `[redacted-email]`;
- redact obvious bearer/authorization token values if present;
- truncate a formatted message to a bounded length (500 characters is
  sufficient) so a large accidental free-text log cannot escape;
- never raise while logging and never log the original value as a fallback.

Add tests in `worker/tests/test_logging_setup.py` that log a sentinel address
and a long sentinel body and assert the address/body does not appear in the
formatted output while the rest of the message and the logger still work. Do
not add a test that reads `.env` or `secrets/`.

Run the existing `test_pipeline.py::test_logs_never_include_email_content` and
`test_extractor.py` privacy tests after the change.

### Step 5 — audit scheduler exception boundaries

`REVIEW.md` NOTE 1 is open: `_run_scheduled` catches only `RUN_LEVEL_ERRORS`,
so an unexpected exception reaches APScheduler's default handler and its
traceback/error text could be logged. Close that gap.

- In `worker/src/worker/scheduler.py`, add a final boundary catch in
  `_run_scheduled` for `Exception` (not `BaseException`) that logs only
  `type(exc).__name__` and does not include `str(exc)`, `repr(exc)` or a
  traceback. The scheduler must stay alive.
- Apply the same class-name-only handling to an unexpected exception from the
  startup batch in `serve`, so a startup crash returns 1 without a traceback.
- Do not add broad catches anywhere else; do not catch `KeyboardInterrupt`,
  `SystemExit` or `BaseException`.
- Keep the existing narrow `RUN_LEVEL_ERRORS` handling and all task 7 scheduler
  behaviour (`gmail-sync`, interval, `max_instances=1`, `coalesce=True`,
  `misfire_grace_time=300`, startup run, lock, SIGTERM shutdown) unchanged.
- Add tests in `worker/tests/test_scheduler.py` proving an unexpected
  `RuntimeError("secret-body-marker")` is logged only by class name (the marker
  is absent), a scheduled failure does not kill the scheduler, and an
  unexpected startup failure returns 1 with no marker in the log.

If you conclude no boundary catch is needed, do not make the change; instead
record the exact audit evidence in `NOTES.md` and report why NOTE 1 is closed.
The default expectation is to add the boundary catch.

### Step 6 — fix `SYNC_INTERVAL_HOURS` validation

`REVIEW.md` NOTE 2 and SPEC §11 require a finite value of at least `0.25`.

In `worker/src/worker/config.py`:

- reject `nan`, `inf`, `-inf`, zero, negative values and values below `0.25`;
- keep accepting exactly `0.25`;
- keep the error a `RuntimeError` with an actionable message that names
  `SYNC_INTERVAL_HOURS` and the minimum;
- do not change any other setting or default.

Add `worker/tests/test_config.py` using `monkeypatch.setenv` and
`Settings.from_env()`. Set only throwaway values such as
`DATABASE_URL=postgresql://unused` and never a real secret. Cover:

- `0.25` accepted;
- `3` accepted;
- `0.24` rejected;
- `0`, `-1`, `nan`, `inf` and `-inf` rejected;
- a non-numeric string rejected;
- missing `DATABASE_URL` still rejects with the existing required-variable
  error.

Do not test by invoking the real process with a real `.env`.

### Step 7 — audit logs, SQL and Gmail scope

Review, without changing behaviour unless a real leak is found:

- worker logging calls: no body, subject, sender, address, snippet, token or
  connection string;
- `pipeline._content_free_error`: only the typed extraction error's bounded,
  content-free message is persisted;
- `gmail_client` error translation: status and class name only, never a response
  body or request URL containing credentials;
- web tRPC errors: no SQL text, connection string or internal exception text
  reaches the client;
- worker SQL: every user/extracted value is a `%s` parameter; no f-string or
  concatenated SQL;
- web SQL: `sql\`\`` fragments are static; user values are bound parameters;
- Gmail scope: exactly
  `https://www.googleapis.com/auth/gmail.readonly` in
  `scripts/gmail_auth.py` and `worker/src/worker/gmail_client.py`, with no
  `gmail.modify`, `gmail.compose`, `gmail.send` or broader scope anywhere.

If a real leak is found, fix it only inside the §3 list and add a regression
test. If it requires a file outside §3, stop and report.

### Step 8 — audit compose and network exposure

Inspect `docker-compose.yml` and confirm:

- `db` has no `ports:` mapping;
- `worker` has no `ports:` mapping;
- `web` binds only `127.0.0.1:${WEB_PORT:-3000}:3000`;
- worker secrets are read-only bind mounts;
- `db`, `migrate`, `web` and `worker` use the internal network;
- the worker `DATABASE_URL` is built from the `POSTGRES_*` values and is not
  copied into a log or report;
- `migrate` is one-shot (`restart: "no"`) and waits for `db` healthy;
- the `queue` profile is absent from v1 startup.

Validate the compose file without printing values:

```powershell
docker compose config --quiet
```

Do not run `docker compose config` without `--quiet`.

### Step 9 — fresh-clone check with synthetic values

Do **not** copy the owner's `.env` or `secrets/`. Create a temporary directory
outside the repository, clone the current committed tree, and create only
throwaway files there:

- a `.env` derived from `.env.example` with an obviously fake password and
  database name;
- a synthetic `secrets/credentials.json` and `secrets/token.json` containing
  placeholder JSON only, with no real client ID, refresh token or account data.

Then, in the temp clone:

```powershell
docker compose config --quiet
docker compose build
docker compose up -d db migrate web
docker compose ps -a migrate
```

Confirm `migrate` exits 0 and `web` starts on `127.0.0.1`. Do not start the
worker and do not run a live batch. Build the worker image separately with
`docker build -t job-tracker-worker-temp ./worker`. Remove the temp clone and
its containers afterwards; never remove the main project's volumes.

If the synthetic clone cannot start because it needs a real Gmail token or
Ollama, report exactly that limitation. Do not substitute the real secrets and
do not claim the live worker passed.

### Step 10 — update NOTES.md

Update `NOTES.md`:

- Mark `### [x] 8. security and code review` checked.
- Set current status to "Tasks 1–8 complete"; keep "live Gmail access pending
  owner action" and note that tasks 9 and 10 are later.
- Add a `## Session notes — task 8 (security review)` section with:
  - files touched and the fact that schema, migrations, contracts, package
    manifests, auth scope and service topology were not changed;
  - the secret/ignore/image-layer audit result;
  - the logging filter and scheduler boundary fix, with tests;
  - the `SYNC_INTERVAL_HOURS` finite >= 0.25 fix, with tests;
  - SQL parameterization and Gmail-scope audit results;
  - compose/network audit (`db` unpublished, web loopback, read-only mounts);
  - every command and exact result;
  - the fresh-clone result, or the exact reason it was not run;
  - the explicit not-run items: live Gmail/Ollama worker, real mailbox,
    5,001-row export guard (already inspected in task 7), database-dependent
    worker tests unless separately run;
  - the fact that no real `.env` or `secrets/` value was read or printed.
- Do not mark any later task complete. Do not commit.

---

## 6. Tests to run

All must pass unless explicitly marked not run.

### 6.1 Worker

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Report the exact pass/skip count. The existing 11 DB tests are opt-in and may
stay skipped; do not enable them unless you can do so without reading `.env` or
`secrets/`.

### 6.2 Web

```powershell
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm run build
```

The existing web suite has 75 passing tests; report the current exact count.

### 6.3 Security checks

- `docker compose config --quiet` — pass/fail only.
- Image path scans for `.env`, credentials and tokens — no paths.
- `git log --all --name-only -- .env secrets` — no output; if output, stop.
- Fresh-clone build and `db`/`migrate`/`web` startup with synthetic values.
- Gmail-scope grep — only `gmail.readonly`.
- SQL audit — no interpolated user values.

### 6.4 Explicitly not run

- No live worker, Gmail batch, real mailbox, Ollama call or `secrets/` mount.
- No `docker compose run worker` or `docker compose exec db env`.
- No full `docker compose config` output.
- No 5,001-row export execution; task 7 inspected the guard.
- No schema/migration changes.

---

## 7. Report format

Reply with exactly this shape, short and factual:

```text
Task 8 complete.

Audit:
- Secrets/ignores: <pass or finding>
- Image layers: <pass or finding>
- Logs: <pass or finding>
- SQL: <pass or finding>
- Gmail scope: <pass or finding>
- Compose/network: <pass or finding>
- Fresh clone: <pass / not run — reason>

Fixes:
- <one line per fix, or "none">

Files:
- <created/edited paths>

Verification:
- worker pytest: <N passed, N skipped>
- worker ruff: <pass/fail>
- worker format: <pass/fail>
- web tests: <N passed>
- typecheck: <pass/fail>
- lint: <pass/fail>
- build: <pass/fail>
- image scan: <pass/fail>
- compose config quiet: <pass/fail>
- fresh clone: <pass/not run — reason>
- live Gmail/Ollama: not run — real mailbox/secrets are out of scope

NOTES.md: updated, not committed.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Do not
include `.env` values, connection strings, tokens, real email data, secret file
contents or long logs.

STOP
