import { jobStatusSchema, type JobStatus } from "@/server/trpc/contracts";

/** Lifecycle order, shared by the board columns and the status selectors. */
export const JOB_STATUS_ORDER = [
  "new",
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
] as const satisfies readonly JobStatus[];

export function isJobStatus(value: unknown): value is JobStatus {
  return jobStatusSchema.safeParse(value).success;
}
