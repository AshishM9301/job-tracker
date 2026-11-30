# Task 10 — opt-in Gmail drafts (never send)

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `SPEC.md` §0, §2, §5.1, §8, §9, §10,
§11, §12 (decisions 4 and 8) and §13, `NOTES.md` (Current status, task 10, Known
limitations), and `REVIEW.md` before editing anything.

Baseline:

- `git --no-pager log --oneline -10` shows HEAD `c83991e`
  ("fix(sync): address take() marker loss and enforce required status TTL") and
  a clean working tree. Tasks 1–9 are committed and complete.
- `REVIEW.md` has **no BLOCKER and no open SHOULD FIX** (verdict
  "SAFE TO COMMIT"; only optional NOTEs). **Task 10 is not blocked.**
- Task 10 is the last unchecked item in `NOTES.md`. Its inputs (tasks 6 and 8)
  are complete. Do not re-open tasks 1–9, do not "fix" REVIEW NOTEs, and do not
  add any task beyond task 10.

---

## 1. Goal

Deliver the task 10 definition of done from `NOTES.md`:

1. An **opt-in** auth helper for the compose scope, writing a separate token.
2. A draft builder from a fixed template.
3. A job-detail "Create draft" action with an exact **preview**.
4. The Gmail draft id is stored in `jobs.draft_id`; nothing else about the job
   changes.
5. **No code path can send email.** No `messages.send`, no `drafts.send`, no
   `mailto:`, no send button.

Done when (implementation, verifiable offline):

- The preview and the created draft come from the **same** server-side builder;
  the client cannot supply subject/body.
- A job that already has `draft_id` never creates a second draft; a second
  sequential click returns the stored id and makes no Gmail call.
- A job without `apply_email` is rejected with `BAD_REQUEST` and no Gmail call.
- The only Gmail endpoint called is `POST /gmail/v1/users/me/drafts`.
- The read-only token (`secrets/token.json`) and `credentials.json` are never
  read, mounted or altered by this feature.
- `npm test`, `typecheck`, `lint`, `build`, worker regression checks and the
  compose checks are green; `NOTES.md` is updated and nothing is committed.

Done when (live, owner action — cannot be verified in this session):

- The draft appears in Gmail exactly once per job, and a human sends it.
  Therefore **leave `### [ ] 10` unchecked** and say live verification is
  pending owner action. Do not claim a live draft was created.

---

## 2. Hard rules (non-negotiable)

- **Never send.** No `messages.send`, `messages/send`, `drafts.send`,
  `drafts/send`, SMTP, or any scope beyond `gmail.compose`. If a library or
  helper would send implicitly, stop and report.
- **Separate, opt-in scope and token.** Compose scope is exactly
  `https://www.googleapis.com/auth/gmail.compose`. The compose token is
  `secrets/token.compose.json`; the helper must refuse to write over
  `secrets/token.json`. The v1 read-only flow and `scripts/gmail_auth.py` stay
  byte-for-byte unchanged.
- **The read-only token is untouched.** `secrets/token.json` and
  `secrets/credentials.json` are never read by the new code, never mounted into
  `web`, and never logged.
- **Secrets.** In this session never open, read, print, grep, hash, copy or
  create anything under `secrets/`, and never read `.env`. Never run the auth
  helper (it is host-only and needs a browser). The new code must never log or
  return the token, access token, client secret, refresh token, draft subject,
  body or recipient address; log only the exception class name.
- **Opt-in, v1 unchanged.** The default `docker compose up` must keep working
  without a compose token: the token mount lives in a separate compose override
  file. Do not add `ports:`, do not change the `web` binding
  (`127.0.0.1:${WEB_PORT:-3000}:3000`), do not start gated services by default.
- **No schema or migration change.** `jobs.draft_id` already exists. Never write
  `status`, `notes`, `applied_at` or any extracted field from this feature; only
  `draft_id` (conditional) and `updated_at`.
- **No new dependency.** Use Node's built-in `fetch`, `Buffer` and
  `node:fs/promises`. No `googleapis`, no `google-auth-library`, no new npm
  package, no resolution step.
- **No worker or queue changes.** Draft creation is a web/tRPC action; do not
  touch `worker/**`, `pipeline.py`, the Redis queue, `consumer.py`, the
  Gmail/Ollama modules, `docker-compose.yml` (the base file), Dockerfiles,
  `.gitignore` or `.dockerignore` (verify them only).
- **Privacy.** Never place a recipient, subject or body into logs, error
  messages, Redis, the database or `NOTES.md`. The only stored value is the
  opaque Gmail draft id.
- **No commits.** Do not `git add`, `git commit` or amend. Leave everything
  uncommitted.

---

## 3. Architecture decision (follow this)

Draft creation is implemented **in the web app** (`web/src/server/drafts/**`),
because the UI needs a synchronous, exact preview and there is no worker HTTP
channel. Consequences, which the prompt expects you to document:

- Only `web` gets the compose token, and only when the owner opts in via
  `docker-compose.drafts.yml`; the worker keeps the read-only token and never
  sees the compose token.
- The compose token is read lazily on `drafts.create` only. `drafts.preview`
  checks **existence** (no read) to report availability.
- The base compose file and all v1 flows are unchanged with the override absent.
  The UI then shows "Draft creation is not configured" and the rest of the app
  works.
- OAuth is a refresh-token grant against the token's `token_uri` (default
  `https://oauth2.googleapis.com/token`); the access token is cached in memory
  until shortly before expiry. No retry loops, no token writes.

---

## 4. Scope — files that may be edited

Create:

- `scripts/gmail_compose_auth.py` — host-only, opt-in OAuth helper for
  `gmail.compose`; writes `secrets/token.compose.json` (default), never prints
  token contents, never touches `secrets/token.json`.
- `docker-compose.drafts.yml` — override that adds to `web` only:
  `GMAIL_COMPOSE_TOKEN_FILE: /secrets/token.compose.json` and the read-only bind
  `./secrets/token.compose.json:/secrets/token.compose.json:ro`. No ports, no
  new services, no base-file changes.
- `web/src/lib/drafts.ts` + `web/src/lib/drafts.test.ts` — pure template builder.
- `web/src/server/drafts/preview.ts` + `preview.test.ts` — server preview
  wrapper and token-existence check.
- `web/src/server/drafts/gmail.ts` + `gmail.test.ts` — token read/refresh, MIME
  and base64url, timeouts, typed errors, injected `fetch`.
- `web/src/server/drafts/create.ts` + `create.test.ts` — orchestration,
  conditional `draft_id` update, per-job single-flight, injected dependencies.
- `web/src/server/trpc/routers/drafts.ts` — `drafts.preview` (query) and
  `drafts.create` (mutation).
- `web/src/components/jobs/CreateDraftPanel.tsx` — preview + confirm UI.

Edit:

- `web/src/server/trpc/contracts.ts` — add `draftPreviewOutputSchema` and
  `draftCreateOutputSchema` (and their types); nothing else.
- `web/src/server/trpc/root.ts` — register `drafts`.
- `web/src/app/jobs/[id]/page.tsx` — render `CreateDraftPanel` with the job's
  id, `applyEmail` presence and `draftId`.
- `.env.example` — add a commented `GMAIL_COMPOSE_TOKEN_FILE` default; no
  values.
- `README.md` — a short "Gmail drafts (opt-in)" subsection.
- `SPEC.md` — only §0.5 (secrets list and which service mounts the compose
  token), §8 (compose phase), §9 (two `drafts` procedures), §10 (detail-page
  action), §11 (`GMAIL_COMPOSE_TOKEN_FILE`), §13 (task 10 status).
- `NOTES.md`

Verify only; do not edit unless a real defect blocks the task, in which case stop
and report:

- `worker/**` (run its suite as a regression check only), `docker-compose.yml`
  (base), both Dockerfiles, both `.dockerignore` files, `.gitignore`
- `web/src/server/jobs/**`, `web/src/server/sync/**`,
  `web/src/components/sync/**`, `web/src/components/board/**`,
  `web/src/lib/**` except the new drafts files
- `web/drizzle/**`, `web/src/server/db/schema.ts`
- `scripts/gmail_auth.py`, `secrets/**`
- `REVIEW.md`, `prompts/**`, `web/package.json`, `web/package-lock.json`

---

## 5. Environment

- Windows + PowerShell. Run every command from
  `E:\projects\endev\job-tracker`, one at a time.
- Start read-only:

  ```powershell
  git status --short
  git --no-pager log --oneline -10
  ```

- **Containers only.** All Python/pytest/ruff runs in the `job-tracker-worker`
  image; all Node/npm/tsc/vitest runs in `job-tracker-web-builder`. Never run
  host Python, `pip`, `pytest`, `ruff`, `npm`, `npx`, `node`, `tsc`, `vitest` or
  `psql`.
- Build the check images:

  ```powershell
  docker build -t job-tracker-worker ./worker
  docker build --target builder -t job-tracker-web-builder ./web
  ```

- Never run the host-only auth helper, never `Get-Content .env`, never read or
  list `secrets/`, never print a full `docker compose config`, never
  `docker compose exec db env`.
- Never start the `worker` or `queue-worker` compose services: they mount
  `secrets/` and would read the owner's mailbox. Only `db`, `migrate` and `web`
  may be started, and only for the UI smoke in §7.4.
- Do not start the drafts override in this session: creating the mount without
  the owner's token file can leave a stray directory inside `secrets/`. The
  override is validated with `docker compose ... config` only.

---

## 6. Design contract

### 6.1 Auth helper

`scripts/gmail_compose_auth.py` mirrors `scripts/gmail_auth.py`:

- `SCOPE = "https://www.googleapis.com/auth/gmail.compose"` (exactly one scope).
- Defaults: `--credentials secrets/credentials.json`,
  `--token secrets/token.compose.json`.
- Refuse to write when the token path resolves to `secrets/token.json` (exit 1,
  short message).
- Run the installed-app flow on `127.0.0.1` with `access_type="offline"` and
  `prompt="consent"`; write the token file; `chmod 0600` best effort.
- Print only the scope and the output path. Missing credentials or dependency →
  one actionable line with **class name only**, exit 1. No traceback, no token.

### 6.2 Template (`web/src/lib/drafts.ts`, pure)

```ts
export type DraftJobInput = {
  title: string; company: string; location: string | null;
  link: string | null; applyEmail: string;
};
export type DraftPreview = { to: string; subject: string; body: string };
export function buildDraft(job: DraftJobInput): DraftPreview;
```

- Subject: `Application: <title> at <company>`.
- Body (plain text, CRLF or LF consistently, no HTML):

  ```text
  Hello,

  I would like to apply for the <title> position at <company>.
  <If location: Location: <location>.>
  <If link: Posting: <link>.>

  I would welcome the chance to discuss how my experience fits the role.

  Best regards,
  [Your name]
  ```

- Inputs come only from `title`, `company`, `location`, `link`, `applyEmail`;
  **never** from notes, email id or extracted email content.
- Strip `\r`/`\n` and control characters from `to` and `subject`; trim; reject
  an invalid `apply_email` (simple `local@domain.tld` check, max 320) by
  throwing a typed `DraftInputError`. Cap subject at 200 chars, body at 20 000
  chars, and reject an over-long title/company rather than truncating silently.
- Deterministic: same job → same output; no dates, random ids or locale.

### 6.3 MIME and Gmail (`web/src/server/drafts/gmail.ts`)

- `buildRawMessage(preview): string`:
  - `MIME-Version: 1.0`, `To:`, `Subject:`, `Content-Type: text/plain;
    charset="UTF-8"`, `Content-Transfer-Encoding: base64`, CRLF line endings.
  - Non-ASCII subject → RFC 2047 `=?UTF-8?B?…?=`; header values must never
    contain CR/LF.
  - Body base64, wrapped at 76 chars. Return base64url **without padding**
    (`Buffer.toString("base64url")`).
- `readComposeToken(path)`:
  - The path is `process.env.GMAIL_COMPOSE_TOKEN_FILE ??
    "/secrets/token.compose.json"`, read lazily on each create, never at import.
  - `fs.readFile` + `JSON.parse`; require `refresh_token`, `client_id`,
    `client_secret`; if `scopes` exists it must include the compose scope;
    `token_uri` optional.
  - Missing file, unreadable file, invalid JSON, missing fields or wrong scope →
    `DraftTokenError` with a fixed message (no path, no content).
- `getAccessToken()`: reuse a cached token until 60 s before `expiry`; otherwise
  `POST` form-encoded `grant_type=refresh_token`, `client_id`, `client_secret`,
  `refresh_token` with a 10 s `AbortSignal.timeout`. Non-200 or malformed body →
  `DraftTokenError`.
- `createGmailDraft(preview)`: `POST https://gmail.googleapis.com/gmail/v1/users/
  me/drafts` with `{ message: { raw } }`, `Authorization: Bearer …`, 10 s
  timeout; 2xx returns `result.id` (string, non-empty); anything else →
  `DraftTransportError` (429/5xx, network, timeout) or `DraftApiError` (other
  4xx), message fixed, response body never surfaced.
- Injectable `fetch` and token reader for tests; no module-level network at
  import time.
- **Never** build a URL containing `messages`, `send` or `drafts/{id}/send`.

### 6.4 Orchestration (`web/src/server/drafts/create.ts`)

```ts
export type DraftResult = { created: boolean; draftId: string };
export async function createDraftForJob(jobId: string, deps?): Promise<DraftResult>;
```

Order:

1. Per-job single-flight: a module-level `Map<string, Promise<DraftResult>>`
   serialises concurrent calls for the same job (UI double-click); remove the
   entry in `finally`.
2. Load the job (reuse `getJobById` or a minimal query; only the fields in
   §6.2 plus `draftId`). Missing → `NOT_FOUND`.
3. `draftId` already set → `{ created: false, draftId }`, **no Gmail call**.
4. No/invalid `apply_email` → `BAD_REQUEST` ("This job has no application
   email."), no Gmail call.
5. `buildDraft` → `createGmailDraft`.
6. `UPDATE jobs SET draft_id = $1, updated_at = now() WHERE id = $2 AND
   draft_id IS NULL RETURNING draft_id`. If no row is returned (lost race),
   re-read `draft_id` and return it with `created: false`; never delete the
   just-created draft, never overwrite an existing id.
7. Never touch `status`, `notes`, `applied_at` or extraction fields.

Residual limitation to record in `NOTES.md`: a crash after Gmail created the
draft but before the DB update, or two separate server processes racing, can
leave one orphan draft; the conditional update and single-flight make the normal
sequential/double-click case exactly-once. v1 is single-user and localhost-only.

### 6.5 Contracts and router

```ts
draftPreviewOutputSchema = z.object({
  to: z.string(), subject: z.string(), body: z.string(), available: z.boolean(),
});
draftCreateOutputSchema = z.object({
  created: z.boolean(), draftId: z.string().min(1),
});
```

- `drafts.preview({ jobId })` → build preview server-side; `available` is
  `true` only if the compose token file exists (`fs.access`, no read). Missing
  apply email → `BAD_REQUEST`; missing job → `NOT_FOUND`.
- `drafts.create({ jobId })` → `createDraftForJob`.
- Error mapping: `DraftInputError` → `BAD_REQUEST`; `DraftTokenError` →
  `PRECONDITION_FAILED`; Gmail transport/API errors → `INTERNAL_SERVER_ERROR`
  with the generic message. Reuse the `run()` wrapper pattern from `jobs.ts`; log only
  `[procedure] <ErrorClass>`. Never expose SQL, Gmail, file or token details.
- Add `PRECONDITION_FAILED` to the SPEC §9 error list.

### 6.6 UI

`CreateDraftPanel` (client component):

- If `draftId` is present: "Draft already created" plus a link to
  `https://mail.google.com/mail/u/0/#drafts` (`target="_blank"`,
  `rel="noreferrer"`); no create button.
- If `applyEmail` is absent: a short hint that the job needs an application
  email; no button.
- Otherwise "Create draft" opens an inline preview (To / Subject / Body,
  read-only) fetched with `drafts.preview`; "Create in Gmail" is disabled while
  pending, when `available` is false, or after success; "Cancel" closes it.
- On success: "Draft created — review it in Gmail before sending", invalidate
  `jobs.byId`, and render the existing-draft state.
- Unavailable: "Draft creation is not configured on this machine."
- No send button, no `mailto:`, no editable recipient/subject/body, no HTML
  preview of the body. Reuse the existing Tailwind classes and layout patterns.

---

## 7. Numbered steps

1. **Baseline.** Run the two git commands; read the SPEC/NOTES/REVIEW sections
   listed at the top, `jobs/[id]/page.tsx`, `JobDetailView`, `detail.ts`,
   `contracts.ts`, `root.ts`, `jobs.ts` (for the `run()` pattern) and
   `scripts/gmail_auth.py`.

2. **Auth helper.** Create `scripts/gmail_compose_auth.py` per §6.1. Do not run
   it. Do not modify `scripts/gmail_auth.py`.

3. **Compose override and env example.** Create `docker-compose.drafts.yml`
   per §4; add the commented `GMAIL_COMPOSE_TOKEN_FILE` line to `.env.example`.
   Confirm (by reading) that `.gitignore` covers `token.*.json` and that both
   `.dockerignore` files still exclude secrets. Do not edit them.

4. **Template + tests.** Implement `web/src/lib/drafts.ts` and
   `drafts.test.ts` per §6.2. Tests cover: exact subject/body, optional
   location/link, CR/LF stripping, non-ASCII title, invalid apply email,
   over-long fields, and determinism. No network, no DB.

5. **Gmail module + tests.** Implement `web/src/server/drafts/gmail.ts` and
   `gmail.test.ts` per §6.3 with an injected `fetch` and token reader. Cover:
   MIME round-trip (decode the base64url raw and assert headers + body),
   header-injection stripping, non-ASCII subject encoding, token cache (one
   refresh for two calls), expiry-triggered refresh, missing/invalid token,
   wrong scope, refresh non-200, drafts non-200, 429, timeout, and that the only
   URL called is `…/users/me/drafts`. Assert no message contains the sentinel
   token/recipient/body text.

6. **Orchestration + tests.** Implement `web/src/server/drafts/create.ts` and
   `create.test.ts` per §6.4 with injected job loader, Gmail client and DB
   updater. Cover: existing draft (no Gmail call), missing apply email,
   success (one call, correct preview, `created: true`), concurrent calls for
   one job (one Gmail call), conditional update returning no row (returns the
   stored id, `created: false`), and Gmail failure (no DB write, generic error).

7. **Preview wrapper + tests.** Implement `web/src/server/drafts/preview.ts`
   per §6.5 and `preview.test.ts` (available true/false via an injected
   existence check; never reads token contents).

8. **Contracts, router, registration.** Add the two schemas, create
   `routers/drafts.ts`, register it in `root.ts`. Keep `jobs.*` untouched.

9. **UI.** Create `CreateDraftPanel.tsx` and render it from
   `web/src/app/jobs/[id]/page.tsx` per §6.6.

10. **Docs and SPEC.** Update `.env.example`, `README.md` (opt-in steps and the
    exact compose command), and only the SPEC sections listed in §4. State
    clearly that drafts are opt-in, the compose token never reaches the worker
    or an image, and no send path exists.

11. **Verification.** Run everything in §8, including the no-send grep and the
    compose-override checks. Fix failures. Do not skip lint or build.

12. **NOTES.md** per §9, then report and end with `STOP`. Do not commit.

---

## 8. Tests to run

### 8.1 Web checks (builder image only)

```powershell
docker build --target builder -t job-tracker-web-builder ./web
docker run --rm job-tracker-web-builder npm test
docker run --rm job-tracker-web-builder npm run typecheck
docker run --rm job-tracker-web-builder npm run lint
docker run --rm job-tracker-web-builder npm run build
```

The suite had **87 passing tests (13 files)** before this task; all existing
cases must stay green and the new files add cases. `vitest` prints a pre-existing
non-fatal Vite config warning.

### 8.2 Worker regression (unchanged code)

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Baseline **173 passed, 11 skipped**; the 11 opt-in DB cases stay skipped. No
worker file may change.

### 8.3 Compose checks (names/quiet only)

```powershell
docker compose config --quiet
docker compose --profile queue config --quiet
docker compose -f docker-compose.yml -f docker-compose.drafts.yml config --quiet
docker compose config --services
docker compose --profile queue config --services
docker compose -f docker-compose.yml -f docker-compose.drafts.yml config --services
```

Service names must stay `db`, `migrate`, `web`, `worker` (plus `redis`,
`queue-worker` on-profile) and no service may gain a published port. Never print
a full config.

### 8.4 No-send and secret-surface checks

```powershell
Get-ChildItem web/src,worker/src -Recurse -Include *.ts,*.tsx,*.py |
  Select-String -Pattern 'messages/send|messages\.send|drafts/send|drafts\.send|gmail\.send'
Get-ChildItem web/src -Recurse -Include *.ts,*.tsx |
  Select-String -Pattern '/gmail/v1/users/me/drafts'
```

The first must print **nothing**. The second must show only the single drafts
endpoint. Also confirm by inspection that `web`'s default compose service has no
`secrets/` mount and that the override adds only the compose token.

### 8.5 UI smoke (no compose token, no drafts override)

```powershell
docker compose up -d db migrate web
docker compose ps -a migrate
```

`migrate` must be `Exited (0)` and `GET /api/trpc/meta.health` must return `ok`.
Open a job detail page (create one temporary fake job through SQL only if the
table is empty — obviously fake title/company, a fake `apply_email` such as
`jobs@example.invalid`, no real address — and delete it afterwards). The panel
must render, the preview must show the generated text, "Create in Gmail" must be
disabled with the "not configured" message, the console must have no errors,
and `jobs.byId` must be unaffected. Do **not** start the drafts override, the
worker or the queue-worker. If no browser is available, report
"UI smoke: not run — no browser" and rely on the unit tests.

### 8.6 Explicitly not run

- No auth helper execution, no browser OAuth, no real compose token, no live
  Gmail API call, no real draft.
- No `worker`/`queue-worker` compose service, no live batch, no Ollama call, no
  `secrets/` access.
- No schema/migration verification beyond confirming they are unchanged; no
  `docker compose down -v`.

---

## 9. Update NOTES.md, do not commit

Add a `## Session notes — task 10 (opt-in Gmail drafts)` section with:

- the architecture decision (web-side, opt-in override, why the compose token
  never reaches the worker or an image) and the accepted crash/race limitation
  from §6.4;
- files created/edited, and confirmation that worker code, schema, migrations,
  the queue, the base compose file, the v1 binding and the read-only token path
  are unchanged;
- the template, MIME behavior, error classes and the exact `drafts` contract;
- every command and exact result, the no-send grep result, and the explicit
  not-run items from §8.6;
- confirmation that no `.env`/`secrets/` value was read or printed and nothing
  was committed;
- the task checkbox decision: **`### [ ] 10` stays unchecked** because live
  Gmail draft creation is owner action; state the implementation is complete and
  the only remaining step is the owner's live verification.

Update Current status accordingly: tasks 1–9 complete; task 10 implemented and
pending live owner verification; live read-only Gmail access still pending owner
action. Do **not** mark task 10 checked, do not edit `REVIEW.md`, do not commit.

---

## 10. Report format

Reply with exactly this shape, short and factual:

```text
Task 10 implementation complete (live verification pending owner).

Done:
- Auth helper: <one line>
- Template/MIME: <one line>
- Preview/create API: <one line>
- UI: <one line>
- Opt-in compose: <one line>

Files:
- created: <paths>
- edited: <paths>

Verification:
- web tests: <N passed (N files)>
- typecheck: <pass/fail>
- lint: <pass/fail>
- build: <pass/fail>
- worker pytest: <N passed, N skipped>
- worker ruff/format: <pass/fail>
- compose base/queue/drafts config: <pass/fail>
- no-send grep: <pass/fail — result>
- UI smoke: <pass/not run — reason>
- live Gmail draft: not run — owner action; no token or secrets/ access

NOTES.md: updated, not committed.
Task 10 checkbox: unchecked — live draft verification pending owner action.
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Never
include `.env` values, token contents, connection strings, recipients, subjects,
draft bodies, real email data or long logs.

STOP
