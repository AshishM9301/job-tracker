# Review status — 2026-11-29

Scope: `REVIEW.md` in the working tree is the **Task 6 Review** (uncommitted).
HEAD `86cc703` contains the **Task 5 Review** in the same file. That version is
superseded as a file, but its BLOCKER/SHOULD FIX findings are still present in
the current code, so both reviews are counted. No commit after either review
touches the named files; the task-6 changes are uncommitted.

| # | Finding | Source | State | Evidence (current code) |
|---|---------|--------|-------|-------------------------|
| 1 | Optimistic move can remove a card without inserting it | REVIEW.md Task 6 BLOCKER 1 | OPEN | `BoardView.tsx` `onMutate` removes from source at 53-56, checks target at 58-59, then moves stats at 66-71; an undefined target leaves the card in no column. |
| 2 | Column drop ignores `dropAllowed` | REVIEW.md Task 6 SHOULD FIX 2 | OPEN | `BoardColumn.tsx` `handleDrop` 54-62 checks only `!id` and same status; `dropAllowed` (38) is used only for `highlighted`. |
| 3 | Stale `nextCursor` can skip rows | REVIEW.md @ 86cc703 Task 5 BLOCKER 1 | OPEN | `JobsView.tsx` 61 uses `keepPreviousData`; 66 exposes `data.nextCursor` unconditionally; `handleNext` 134-138 sends it with new filters. |
| 4 | Cursor values are shape-validated only | REVIEW.md @ 86cc703 Task 5 SHOULD FIX 2 | OPEN | `cursor.ts` 26-27 are regex-only; 33-34 accept mixed-case company/title; `valueExpression` 76-88 casts. |
| 5 | Pagination predicates are not behavior-tested | REVIEW.md @ 86cc703 Task 5 SHOULD FIX 3 | OPEN | `cursor.test.ts` 105-114 only asserts `toBeDefined()`; no SQL/params, NULL-tail or id-tiebreaker assertions. |

**Counts: RESOLVED 0 / OPEN 5 / UNCLEAR 0.**

## NOTE items (optional; not counted, not fixed)

- Task 6 #3 detail read is not a snapshot (`detail.ts`).
- Task 6 #4 notes blur can duplicate an in-flight save (`NotesEditor.tsx`).
- Task 6 #5 core mutation semantics lack a committed test.
- Task 5 #4 filter helpers untested; #5 long filter input; #6 limit select; #7 clear-all; #8 history stack; #9 worker `db.py` commit.

No BLOCKER/SHOULD FIX is resolved or unclear. Fix prompt: `prompts/fix-1.md`.
