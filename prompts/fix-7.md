# Fix 7 — resolver index mapping (BLOCKER), numeric-host policy, SPEC drift

You are a fresh coding session in `E:\projects\endev\job-tracker` on Windows
(PowerShell). Read this whole prompt, then `REVIEW.md` (fix-6 review), `SPEC.md` §5.1,
§6.4, §7.2 step 3 and §12 decisions 28–29,
`worker/src/worker/extractor.py` (`_maybe_resolve_links`), `worker/src/worker/url_safety.py`,
`worker/src/worker/gmail_client.py` (`_with_links`), and the fix-6 tests in
`worker/tests/{test_extractor,test_url_safety,test_gmail_client}.py` before editing.

## Baseline

- `git status` shows the **uncommitted fix-6 working tree** (gmail client, link,
  extractor, models, url_safety, four tests, `JobDetailView.tsx`, `SPEC.md`,
  `NOTES.md`, plus untracked `worker/src/worker/url_safety.py`,
  `worker/tests/test_url_safety.py`, `prompts/fix-6.md`) and a modified `REVIEW.md`.
- HEAD is `42da5e3` (fix 5). Fix 6 is **not committed** and must stay that way: do not
  stage, commit, revert or rewrite any of it. You are adding a corrective patch on top
  of the working tree.
- `REVIEW.md` verdict is **FIX FIRST**: 1 BLOCKER, 2 SHOULD FIX, plus NOTEs. **The
  fix-6 work is blocked until this session is green.** This session fixes only the
  BLOCKER and the two SHOULD FIX items; the NOTEs stay out of scope (except the test
  cases in §Tests that prove the BLOCKER).
- Task 10 is the only unchecked `NOTES.md` task but is implemented and committed
  (`d1c5259`); it stays unchecked pending owner verification. Do not touch drafts.

## BLOCKER — resolver position vs original job index

`extractor.py` `_maybe_resolve_links` (around lines 214–258) builds the prompt from
`missing` (the original indices of jobs whose `link` is null) but numbers the lines
`0..k-1`:

```python
for number, index in enumerate(missing):
    lines.append(f"{number}. title=…")
```

Validation and assignment then treat the model's `job` as an **original** index:

```python
if entry.job not in missing or entry.job in used_jobs or entry.link is None:
    continue
...
resolved.jobs[entry.job].link = candidates[entry.link]
```

With `missing = [1, 2]`, the prompt offers positions `0` and `1`; the answer `0` is
dropped (`0 not in missing`) and `1` is written to `jobs[1]` — the *first* null job —
instead of `jobs[2]`. Every non-contiguous case silently drops or mis-assigns links.
The existing tests only use `missing = [0, 1]`, where position and index coincide.

**Required fix:** keep the prompt numbering as positions `0..k-1` over `missing` (this
matches SPEC §6.4's "numbered null-linked jobs"), and map the position back:

```python
if not 0 <= entry.job < len(missing) or entry.job in used_positions or entry.link is None:
    continue
...
original = missing[entry.job]
resolved.jobs[original].link = candidates[entry.link]
```

Duplicate detection must be on the **position** (`used_positions`), not the original
index. Update the helper docstring/comment so the convention is explicit, and add the
same sentence to SPEC §6.4: "The resolver numbers only the null-linked jobs, `0..k-1`
in `jobs` order; the worker maps that position back to the original job index, so
contiguous and non-contiguous subsets behave identically."

Also keep the existing rules: never overwrite a non-null link, ignore out-of-range and
duplicate candidate indices, accept `null`, one call, failures leave the extraction
unchanged and never fail the email.

## SHOULD FIX 1 — SPEC drift after fix 6

- `SPEC.md` §7.2 step 3 still says the `Links:` block is appended "only when the chosen
  body has no `http://`/`https://`". The code now appends the anchors **missing** from
  the truncated body even when the body has unrelated URLs. Rewrite that sentence to
  the actual rule (append only the candidate URLs not already present in the
  truncated body).
- `SPEC.md` §12 decision 28 repeats the superseded "appended only when …" wording.
  Revise it to the same rule (or mark it superseded by the fix-6 behaviour) so the
  decision log no longer contradicts the code.
- Keep every other SPEC section untouched; §6.4 is the only other allowed edit (the
  numbering sentence above).

## SHOULD FIX 2 — legacy numeric hosts bypass the IP check

`url_safety.is_safe_http_url` rejects dotted-quad and IPv6 hosts via
`ipaddress.ip_address`, but browsers also resolve legacy IPv4 spellings that
`ipaddress` rejects:

- `http://2130706433/` (decimal 127.0.0.1)
- `http://127.1/` (short form)
- `http://0x7f000001/` (hex)
- `http://0177.0.0.1/` (octal)

All four currently pass the policy. Extend the check (string parsing only, no DNS):
after the `ipaddress` check, also reject the host when `socket.inet_aton(host)`
succeeds (it parses these legacy forms without resolving names), and as a belt-and-
braces rule reject a host that is entirely decimal/hex/dotted digits
(`^(0x[0-9a-f]+|[0-9]+)(\.[0-9]+)*$`, case-insensitive). Add a short comment that
`socket` is used for parsing only.

Do **not** reject normal domains that merely contain digits, e.g. `https://123.com` or
`https://1.2.3.4.example.com` — both have a real TLD and `inet_aton` fails on them.

## Scope — files that may be edited

- `worker/src/worker/extractor.py` — `_maybe_resolve_links` mapping and its docstring.
- `worker/src/worker/url_safety.py` — legacy numeric-host rejection.
- `worker/tests/test_extractor.py` — BLOCKER regression cases.
- `worker/tests/test_url_safety.py` — numeric-host cases.
- `SPEC.md` — only §6.4, §7.2 step 3 and §12 decision 28.
- `NOTES.md`

Verify only; do not edit:

- every other file in the uncommitted fix-6 set (`gmail_client.py`, `link.py`,
  `models.py`, `test_gmail_client.py`, `test_link.py`, `test_pipeline.py`,
  `JobDetailView.tsx`), `worker/src/worker/{db,pipeline,filter,run,cli,consumer,
  scheduler,ollama_client,logging_setup}.py`, the rest of `worker/tests/**`
- `web/**`, `docker-compose*.yml`, both Dockerfiles, both `.dockerignore` files,
  `.gitignore`, `scripts/**`, `secrets/**`, `.env`, `web/drizzle/**`
- `REVIEW.md`, `prompts/**` (including `prompts/fix-6.md`)

## Hard rules

- **Do not implement the other REVIEW NOTEs.** Note 1 (google/shortener subdomains),
  note 2 (double append), note 3 (resolver error logging), note 4 (candidate limit) and
  note 6 (model bounds) are out of scope; note 5's missing test cases that prove the
  BLOCKER are in scope.
- **No fetching, no DNS, no network.** `socket.inet_aton` is string parsing only.
- Never read or print `.env`/`secrets/`; no live Gmail/Ollama; no `worker`/
  `queue-worker` service; no DB read/write; no schema/migration change; no new
  dependency.
- **No commit.** Do not `git add`, `git commit` or amend. Do not revert the uncommitted
  fix-6 tree. Do not edit `REVIEW.md`.

## Tests (worker image only; never host Python)

Add to `test_extractor.py`, using the existing fake-Ollama pattern:

1. **Non-contiguous, linked-first**: three jobs where job 0 has a link, jobs 1 and 2
   are null; resolver returns positions `0 → candidate A`, `1 → candidate B`. Assert
   `jobs[1].link == A`, `jobs[2].link == B`, and `jobs[0]` is unchanged. This case must
   **fail on the current code** (job 0's answer discarded, B written to job 1) — record
   the before/after in NOTES.
2. **Non-contiguous, linked-middle**: job 0 null, job 1 linked, job 2 null; positions
   `0 → A`, `1 → B`; assert jobs 0 and 2 get them.
3. **Linked job untouched**: resolver returns a position for a job that already has a
   link; assert no change (and the position is ignored).
4. **Out-of-range position**: `job = len(missing)` and negative values are ignored.
5. **Duplicate position**: two entries with the same `job` position; the first valid
   one wins.
6. **Candidate already used by an existing link** is not offered and cannot be
   assigned.
7. Assert the resolver user message still contains only the null-job fields and
   candidate URLs (no email body), and that the numbering starts at `0` over the
   listed subset.

Add to `test_url_safety.py`:

- `http://2130706433/`, `http://127.1/`, `http://0x7f000001/`, `http://0177.0.0.1/`,
  `http://0x7f.0.0.1/` → `False`
- `http://127.0.0.1/`, `http://[::1]/` → `False` (already covered; keep)
- `https://123.com/`, `https://1.2.3.4.example.com/jobs` → `True`
- a normal `https://www.naukri.com/job-listings-…` → `True`

Commands:

```powershell
docker build -t job-tracker-worker ./worker
docker run --rm job-tracker-worker pytest tests/test_extractor.py tests/test_url_safety.py -q
docker run --rm job-tracker-worker pytest
docker run --rm job-tracker-worker ruff check --no-cache .
docker run --rm job-tracker-worker ruff format --check --no-cache .
```

Baseline: **237 passed, 13 skipped** (fix-6 tree). All existing cases must stay green;
the opt-in DB cases stay skipped. No web test run is required (no web file changes).

## Numbered steps

1. **Baseline (read-only).** Run `git status` and
   `git --no-pager log --oneline -10`. Read the fix-6 diff of `extractor.py`,
   `url_safety.py`, `gmail_client.py`, `SPEC.md`, and `REVIEW.md`.
2. **Reproduce the BLOCKER.** Add test 1; run it and confirm it fails with the current
   mapping (record the assertion). Keep the failure output for NOTES.
3. **Fix the mapping** per the BLOCKER section (position → `missing[position]`);
   update the docstring. Make tests 1–7 pass.
4. **Harden `url_safety`** with the legacy numeric-host check and its tests; keep
   `https://123.com` and `https://1.2.3.4.example.com` true.
5. **SPEC corrections**: §6.4 numbering sentence, §7.2 step 3 wording, §12 decision 28
   wording. Nothing else.
6. **Full suite, ruff check, ruff format.** Fix real failures only.
7. **NOTES.md** per §NOTES, then report and end with `STOP`. Do not commit.

## Update NOTES.md, do not commit

Append a `## Session notes — fix 7 (resolver index mapping)` section with:

- the BLOCKER in two or three sentences (prompt positions vs original indices, the
  `missing = [1, 2]` counterexample) and the before/after result of test 1;
- the two SHOULD FIX items and what changed;
- files edited; confirmation that the rest of the fix-6 set, the web app, schema,
  migrations, dependencies and the drafts feature are unchanged;
- every command and exact result (targeted tests, full suite, ruff check, format);
- confirmation that no `.env`/`secrets/` value was read or printed, no live call ran,
  no URL was fetched, no row was written, and nothing was committed;
- the statement that the fix-6 tree is still uncommitted and the task remains
  **blocked until the owner commits and re-reviews** (or the next review clears it).

Update "Current status": fix 7 applied to the uncommitted fix-6 tree; task 10
unchanged (unchecked, owner-gated). Do not edit `REVIEW.md`.

## Report format

```text
Fix 7 complete (resolver index mapping + host policy + SPEC drift).

Blocker: <one line>
Should fix 1: <one line>
Should fix 2: <one line>

Files:
- edited: <paths>

Verification:
- non-contiguous regression before fix: <failed — link written to wrong job>
- targeted pytest: <N passed>
- full worker pytest: <N passed, N skipped>
- ruff check: <pass/fail>
- ruff format --check: <pass/fail>
- web tests: not run — no web file changed

NOTES.md: updated, not committed.
Fix-6 tree: still uncommitted; task remains blocked until re-review.
Task 10 checkbox: unchanged (unchecked).
Deviations: <none or list>

STOP
```

If a check failed or could not run, say so plainly; do not mark it pass. Never include
`.env` values, tokens, email bodies, subjects, addresses or long logs.

STOP
