# Review — task 10 opt-in Gmail drafts (working tree vs c83991e)

Reviewed the task-10 set (auth helper, compose override, draft builder/server/UI, the
edited docs/contracts/root/detail page) against `prompts/task-10.md` and `SPEC.md`.
Read-only: no docker/python/node/npm/pip ran, so every `NOTES.md` result is **unverified**.

## BLOCKER

None.

## SHOULD FIX

None. The token reader's "if `scopes` exists it must include compose" rule is exactly
what `prompts/task-10.md` §6.3 prescribes, so the looser check is not a defect.

## NOTE

1. `gmail.ts` 67-74: `composeTokenExists` uses F_OK `access()`, so a directory at the
   bind-mount path (Docker creates one when the token is absent) reports `available:
   true`; §6.5 mandates `fs.access`, but `stat().isFile()`/`R_OK` would be safer.
2. `gmail.ts` 123-138 and 55-60/216-217: refresh network/timeout/5xx become
   `DraftTokenError` ("not configured"), so a transient Google outage looks like broken
   setup; a drafts 401 also leaves the cached token in place until expiry (~1 h). Mapping
   transport failures separately and clearing on 401 would recover sooner.
3. `gmail.ts` 94-97, 114-137: `token_uri` is taken from the token file unchanged, so a
   tampered token file could send the refresh token/client secret to a non-Google host.
   The task permits an optional `token_uri`; restricting it to `https:` (ideally the
   Google host) is defence in depth.
4. `create.ts` 100-115: single-flight is process-local, so two web processes can still
   create two drafts for one job. This is the documented orphan limitation; it also
   covers a DB error *after* Gmail succeeds, not only a crash.
5. `scripts/gmail_compose_auth.py` 38-44 prints the full credentials path, while §6.1
   asks for "one actionable line with class name only" (the path is not secret content).
   The `--token` guard (34) also compares resolved paths case-sensitively, so a case
   variant of `secrets/token.json` on Windows could bypass it.
6. `web/.dockerignore` does not list `secrets`/`token*.json`. No live leak: the `web`
   build context is `./web`, secrets live at the repo root, and root/worker
   `.dockerignore` do exclude them. The prompt's "both `.dockerignore` files exclude
   secrets" check is not literally true for `web`; report the context boundary instead.
7. `web/src/app/jobs/[id]/page.tsx` 14-27: the server fetches the full job (with history)
   only to read `applyEmail`/`draftId`, then `JobDetailView` fetches it again; a DB error
   now yields a server error page. A narrow query or passing data down would avoid both.
8. Tests are strong (real builder, fake fetch with sentinels, injected deps), but no case
   exercises the real Drizzle conditional update (`create.ts` 51-58), none asserts the
   refresh POST body fields (only the token URL), and the router error mapping is untested.
9. `lib/drafts.ts` 48-52: a blank `title`/`company` throws "This job has no application
   email.", which is misleading because the recipient may be valid; use a distinct fixed
   message (only a generic toast is shown today).
10. `contracts.ts` 205 adds `draftJobIdInputSchema` beyond §4's "two output schemas …
    nothing else"; §6.5's `{ jobId }` input needs it, so it is benign.
11. `SPEC.md` §0.6 still calls compose a "later" phase while §0.5/§13 now say implemented;
    §0.6 was outside the allowed edit list, so this is a doc follow-up.
12. `prompts/task-10.md` is modified; `NOTES.md` attributes it to the owner, which this
    review cannot verify. Treated as workflow input, not app code.
13. Live behaviour is **unverified**: a real draft, Gmail's acceptance of the MIME without
    `From`/`Date`, and whether the `nextjs` (uid 1001) container can read a host `0600`
    token mount on Linux. The override was only `config`-validated.

## Verified by inspection

- **Privacy:** no subject, body, recipient or token is logged or returned in an error; the
  router logs only `[procedure] <ErrorClass>`, errors use fixed messages, and only
  `jobs.draft_id` + `updated_at` are written. Tests use `.invalid` sentinels; docs/tests
  contain only fake addresses.
- **Secrets/scope:** the compose token is separate (`secrets/token.compose.json`); the
  helper requests exactly `gmail.compose`; the worker's `gmail.readonly` path and
  `scripts/gmail_auth.py` are untouched; `.gitignore` covers `token.*.json`; the base
  `web` service has no secrets mount and the override mounts only the compose token.
- **No send path and spec:** grep found no `messages/send`, `drafts/send`, `gmail.send` or
  `mailto:`; the only Gmail URL is the `…/users/me/drafts` constant. Worker/pipeline/
  `db.py`/schema/migrations are unchanged and `draft_id` exists in `0000`; the update is
  conditional on `draft_id IS NULL`, a second sequential call returns the stored id with no
  Gmail call, Gmail failure writes nothing, SQL is parameterised.
- **Scope:** every created/edited application file is on the task-10 allowed list (the
  prompt file is the only exception, per NOTES).

**Verdict: SAFE TO COMMIT.**

STOP
