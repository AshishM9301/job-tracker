# Task 6 Review

Scope: uncommitted task-6 changes since 86cc703. Read-only; no checks were run,
so NOTES.md's typecheck/lint/build/test/smoke/manual results are unverified.
The 50 unit cases match the 10 test files by count.

## BLOCKER

1. **Optimistic move can remove a card without inserting it.**
   `web/src/components/board/BoardView.tsx` `onMutate` (51-71) removes the job
   from the source column (53-56) and adjusts stats (66-71) before checking the
   target cache (58-59). When the target column's `jobs.list` data is undefined
   (initial load, failed column query, evicted cache), the card is in no column
   and the counts are shifted until `onSettled` refetches. This breaks the §5.4
   optimistic-move contract and is visible whenever a column shows its
   error/Retry state.
   Fix: resolve `target` first; only remove from source, insert into target and
   call `moveStats` when both `source.data` and `target` exist. Otherwise return
   the snapshots unchanged and let the mutation plus invalidation reconcile.

## SHOULD FIX

2. **Column drop ignores `dropAllowed`.**
   `web/src/components/board/BoardColumn.tsx` `handleDrop` (54-62) checks only
   `!id` and `dragSource === status`; `dropAllowed` (38), which also covers
   `disabled` and a null `dragSource`, is used only for highlighting. Dragging
   selected text or a link into a column calls `updateStatus` with a non-UUID
   and shows a spurious error; a drop while a move is pending is stopped only by
   `BoardView.handleMove`'s pending guard.
   Fix: after `setEnterDepth(0)`, `if (!dropAllowed || !id) return;` (or check
   `disabled`, `dragSource === null` and same status explicitly).

## NOTE

3. **Detail read is not a snapshot.** `web/src/server/jobs/detail.ts`
   `getJobById` (12-20) reads `jobs` then `status_history` in separate
   autocommit queries; a concurrent status write can return a header status that
   disagrees with the last timeline entry. Fix: read both in one
   repeatable-read transaction or a single joined/lateral query.

4. **Notes blur can duplicate an in-flight save.**
   `web/src/components/jobs/NotesEditor.tsx` `save` (50-53, 72-77) sets
   `pendingRef` when called while a save is in flight, even if the text is
   unchanged; `handleBlur` (95-101) can trigger this during the debounce save,
   so `finally` sends the same text again (a no-op `jobs.update`). The debounce
   also fires after a type-and-revert. Fix: clear `pendingRef` in the success
   branch when the normalized text matches, and skip the timer save when
   `dirtyRef` is false.

5. **Core mutation semantics lack a committed test.** The 30 new tests cover
   the pure helpers; `updateStatus` (no-op, first-only `applied_at`, history
   rollback) and `getJobById` ordering were exercised only by the deleted smoke
   script, whose 16-check claim cannot be re-run here. Fix: record the gap as
   accepted, or add a DB-backed test if the task allowlist permits.

## Verified

- Scope: only task-6 allowlisted files plus `prompts/task-6.md`; no schema,
  migration, package, worker, task-5 or task-7 edits; `create`/`delete` remain
  `NOT_IMPLEMENTED`.
- Contract: only `history` made nullable; SPEC §9 matches; a no-op writes
  nothing and leaves `updated_at`/`applied_at` untouched.
- Privacy/secrets: detail renders job fields, apply email as plain text and
  email id; draft id is not rendered, and there is no `mailto:`, email
  body/subject/sender, SQL or connection text.
- Server: `FOR UPDATE`, post-lock `changedAt`, exactly one history row on a real
  change, rollback if the insert fails, first-only `applied_at`, `CONFLICT` on
  `jobs_link_unique`; values are bound.
- UI: seven columns, cap hint, per-column states, native DnD + select, snapshot
  rollback, debounced serialized notes, server-ordered timeline.
- Unverified: test/typecheck/lint/build/smoke/manual results in NOTES.md.

FIX FIRST
