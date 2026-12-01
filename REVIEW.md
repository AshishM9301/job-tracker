# Review - working tree fix 6 + fix 7 vs 42da5e3

Fix 6 adds the URL policy, resolver and UI fallback; fix 7 applies the review fixes.
Files: new `url_safety.py`, `test_url_safety.py`; edited `gmail_client.py`, `link.py`,
`extractor.py`, `models.py`, four tests, `JobDetailView.tsx`, `SPEC.md`, `NOTES.md`;
untracked `prompts/fix-6.md`, `prompts/fix-7.md`. No docker/python/node/npm/pip ran, so
the `NOTES.md` results (253 passed, 13 skipped, ruff, web 124) are **unverified**.

## BLOCKER

None. The fix-7 mapping is correct: the prompt numbers the null-linked jobs `0..k-1`
and validation/assignment use that position (`0 <= entry.job < len(missing)`,
`used_positions`, `original = missing[entry.job]`). New tests cover linked-first,
linked-middle, duplicate and out-of-range positions; the first two would have failed on
the old code, so the previously reported mis-assignment is genuinely fixed.

## SHOULD FIX

None. Both prior SHOULD FIX items are resolved: SPEC §7.2 step 3 and decision 28 now
describe appending only candidates missing from the truncated body, and
`is_safe_http_url` rejects legacy numeric IPv4 spellings via `socket.inet_aton` (string
parsing only) plus `_NUMERIC_HOST_RE`, with tests keeping `123.com` and
`1.2.3.4.example.com` allowed.

## NOTE

1. `url_safety.py` 56-80: policy gaps outside fix-7 scope remain — `google.com/url` is
   matched only for the exact path `/url` (`/url/`, subdomains pass), shorteners match
   exact hosts only (`sub.bit.ly` passes), and IPv6 zone-id hosts (`[fe80::1%25eth0]`)
   pass. Consider suffix checks and rejecting `%` zone IDs later.
2. `gmail_client.py` 325-335: "already present" uses `safe_links(body, limit=200)` (which
   strips trailing punctuation and stops at 200) while `_add_link` does neither, so an
   href like `.../a)` or a later URL can be appended twice. Share one normalization
   helper.
3. `extractor.py` 222, 243-245: candidates are every safe URL in the body, including
   unsubscribe/tracking links, and are capped at `safe_links`' default 60, so the model
   can map a semantically wrong candidate and anchors beyond the 60th never resolve.
   The residual risk is documented in NOTES; a candidate allowlist or `limit=MAX_HREFS`
   would narrow it.
4. `extractor.py` 243-245: `except Exception` also swallows `OllamaUnavailableError`
   (4xx/config) per email. Matches the brief (never fail the email), but a persistent
   resolver problem appears only as a per-email warning; consider logging once per batch.
5. `models.py` 42-54: `ResolvedLink.job le=24` and `LinkResolution.links max_length=25`
   duplicate `Extraction.jobs`' 25-job bound; drift risk if that changes. `link` still
   relies on the manual range check.
6. Tests: `test_pipeline.py` 205-219 stubs `extract_fn`, so the pipeline case still does
   not exercise the real resolver; the sample round-trip test now makes a resolver call
   whose invalid response is swallowed without asserting the count; the web "View source
   email" fallback has no test. The new mapping tests themselves are real (actual parser/
   models over `MockTransport`).
7. Scope: every created/edited app file is on the fix-6/7 allow-lists; `SPEC.md` edits stay
   in §5.1/§6/§7.2/§10/§12; `prompts/fix-6.md` and `prompts/fix-7.md` are untracked task
   inputs and `REVIEW.md` is the reviewer artifact — none should be committed with the app
   change unless intended.
8. Privacy/secrets verified: the resolver message carries only null-job title/company/
   location and vetted candidates (tests assert the body is absent), failures log only the
   class name, `url_safety` performs no network/DNS work, no dependency or `.env`/
   `secrets` change, and the UI link uses the fixed Gmail host, `encodeURIComponent`,
   `target="_blank"` and `rel="noopener noreferrer"`.

## Verified by inspection

- Resolver: position mapping correct, index-only, never overwrites a non-null link,
  rejects out-of-range/duplicate positions and reused/invalid candidates, one extra call,
  any failure leaves the extraction unchanged, owned client still closed in `finally`.
- URL guard runs before storage (`link.py`) and before appending (`_add_link`); unsafe
  links become `text:` keys or are dropped; 200/2 000 caps and plain-preferred order hold.
- SQL, ledger, retries, lookback, filter, upsert fill-empty rules and dedupe keys are
  untouched; this change writes no row itself, so idempotency and failure isolation are
  unchanged.

**Verdict: SAFE TO COMMIT.**

STOP
