import type { JobStatus, JobSummary } from "@/server/trpc/contracts";

/** The exact jobs.list input used by every board column. */
export function boardListInput(status: JobStatus) {
  return {
    status: [status],
    sort: "created_at" as const,
    dir: "desc" as const,
    limit: 100,
  };
}

/** created_at DESC, then id DESC. Does not mutate its arguments. */
export function compareJobs(a: JobSummary, b: JobSummary): number {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

/** Insert into an already-ordered column without duplicating an existing id. */
export function insertJobSorted(column: readonly JobSummary[], job: JobSummary): JobSummary[] {
  if (column.some((item) => item.id === job.id)) return [...column];
  return [...column, job].sort(compareJobs);
}

export function removeJob(column: readonly JobSummary[], id: string): JobSummary[] {
  return column.filter((item) => item.id !== id);
}

export interface OptimisticMovePlan {
  source: JobSummary[];
  target: JobSummary[];
  stats: Record<JobStatus, number> | null;
}

/**
 * Plan an optimistic move from cached columns. Returns null unless both the
 * source and target columns have data and the job exists with a different
 * status, so a card is never removed without a destination.
 */
export function planOptimisticMove(
  source: { status: JobStatus; items: readonly JobSummary[] } | undefined,
  target: { status: JobStatus; items: readonly JobSummary[] } | undefined,
  stats: Record<JobStatus, number> | undefined,
  id: string,
  to: JobStatus,
): OptimisticMovePlan | null {
  if (!source || !target) return null;
  const moved = source.items.find((item) => item.id === id);
  if (!moved || moved.status === to) return null;
  return {
    source: removeJob(source.items, id),
    target: insertJobSorted(target.items, { ...moved, status: to }).slice(0, 100),
    stats: stats ? moveStats(stats, source.status, to) : null,
  };
}

/** A drop is allowed only for a real card crossing columns while enabled. */
export function canDropOnColumn(
  dragSource: JobStatus | null,
  target: JobStatus,
  disabled: boolean,
): boolean {
  return dragSource !== null && dragSource !== target && !disabled;
}

/** Optimistic column counts; a same-status move is a no-op. */
export function moveStats(
  byStatus: Record<JobStatus, number>,
  from: JobStatus,
  to: JobStatus,
): Record<JobStatus, number> {
  if (from === to) return byStatus;
  return {
    ...byStatus,
    [from]: Math.max(0, byStatus[from] - 1),
    [to]: byStatus[to] + 1,
  };
}
