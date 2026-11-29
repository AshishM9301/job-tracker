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
