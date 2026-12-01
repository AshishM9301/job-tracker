# Review - working-tree fix 5 (HTML links) vs ff64870

Changes: `worker/src/worker/gmail_client.py`, `worker/tests/test_gmail_client.py`,
`SPEC.md` (7.2 step 3 + decision 28 only) and `NOTES.md`; untracked `prompts/fix-5.md`
is task input; `REVIEW.md` is the reviewer artifact. No docker/python/node/npm/pip ran,
so the `NOTES.md` results (24/179 passed, 13 skipped, ruff) are **unverified**.

## BLOCKER

None. The fix only changes the text handed to the extractor; `db.py`, `pipeline.py`,
`link.py`, the schema/migrations and the task-10 drafts feature are untouched, and the
committed autocommit fix is unchanged.

## SHOULD FIX

None.

## NOTE

1. `gmail_client.py` 68-90: `_add_link` runs for **every** non-skipped start tag, not only
   `<a>`, so `<link>`/`<area>` `href` values (e.g. a body-level stylesheet or CDN URL) can
   enter the `Links:` block and reach the extractor. Gate the call on `tag.casefold() == "a"`
   (or pass the tag) to match the prompt's "anchor targets" wording.
2. `gmail_client.py` 320-325: the fallback is suppressed by **any** `http(s)` in the chosen
   body. An HTML-only alert whose visible text also contains a "view in browser"/unsubscribe
   URL still loses its job anchors. This matches SPEC/prompt wording, but conflicts with the
   prompt's stated goal; appending only links not already present would be safer.
3. `gmail_client.py` 321-323: the `http(s)` check runs on the untruncated body, so a URL after
   char 12 000 suppresses the block and is then cut away by line 325. Check the truncated body
   (`body[:MAX_BODY_CHARS]`) instead.
4. `gmail_client.py` 321: `body.casefold()` copies the whole plain part (up to Gmail's message
   limit) before slicing; slice first. `_collect_html` (121-136) now parses every HTML part
   (previously only the first) and `_seen_links` grows with distinct anchors — bounded only by
   message size.
5. `gmail_client.py` 117-118: `_strip_html` is now dead code (no caller, no test import);
   remove it or keep it deliberately for the anchor-free path.
6. Capping in `get_message` (325) happens before `pipeline.is_candidate` (71), which keyword-
   matches the body: a keyword past char 12 000 in a long plain body no longer qualifies the
   email, while the added `Links:` URLs can now qualify one. Filtering behaviour changes for
   edge cases; sender allowlists normally cover this.
7. Tests are real (actual parser, real `normalize_link`, fake transport) and cover the Naukri
   path and caps. Missing: `href` inside `<script>/<style>/<head>` is ignored; non-`<a>` `href`
   is ignored; HTML text already containing a URL; exact 2 000-char URL boundary; uppercase
   scheme in the plain body.
8. Privacy/secrets: no new logging or error text carries a URL/body; test URLs are synthetic.
   Real job URLs reach Ollama and `jobs.link` by design (normalized by the unchanged
   `link.py`, which drops known tracking params for all hosts). No `.env`/`secrets/` access.
9. Docs: only SPEC 7.2 step 3 and decision 28 changed, as allowed; the claims in `NOTES.md`
   are unverified here, though test 1's before-fix assertion is consistent with the old code.
10. Scope: `gmail_client.py`, `test_gmail_client.py`, `SPEC.md` (allowed sections),
    `NOTES.md`; `prompts/fix-5.md` is untracked task input; no other file changed.

## Verified by inspection

- **Link capture:** only stripped `http://`/`https://` values with a non-empty host pass;
  `mailto:`, `javascript:`, fragments and relative URLs are rejected; exact dedupe, 200-link
  and 2 000-char caps hold; parsing errors still yield an empty body as before.
- **Cap math:** `_with_links` reserves `header + links` inside 12 000 and slices only the prose,
  so the final body is `<= 12 000` and the block is intact; anchor-free HTML output is byte-
  identical (`Hello & welcome`), and `text/plain` still wins when present.
- **Spec invariants:** no change to transient-no-ledger, invalid-LLM `failed`+`attempts`,
  fixed lookback, fill-empty-only upserts, link-conflict fallback or per-source dedupe keys.
- **Idempotency:** already-`ok` emails remain skipped; the 11 stale Naukri rows stay
  `link NULL` (documented owner decision), and no row is written by this change.
- **Failure isolation:** per-email error handling is untouched; a bad HTML part cannot stop a
  batch.
- **SQL:** none added or changed, so parameterization is unaffected.

**Verdict: SAFE TO COMMIT.**

STOP
