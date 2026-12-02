/**
 * tRPC contract: every input and output is defined here, once.
 * Routers in ./routers are stubs that throw NOT_IMPLEMENTED until the
 * corresponding NOTES.md task.
 */
import { z } from "zod";

export const jobStatusSchema = z.enum([
  "new",
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
]);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const JOB_SOURCES = [
  "linkedin",
  "naukri",
  "indeed",
  "glassdoor",
  "wellfound",
  "recruiter",
  "gmail",
  "other",
] as const;

export const jobSourceSchema = z.enum(JOB_SOURCES);
export type JobSource = z.infer<typeof jobSourceSchema>;

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

const uuidSchema = z.string().uuid();

export const jobSummarySchema = z.object({
  id: uuidSchema,
  title: z.string(),
  company: z.string(),
  location: z.string().nullable(),
  link: z.string().nullable(),
  source: z.string(),
  status: jobStatusSchema,
  postedDate: z.string().nullable(),
  appliedAt: z.string().nullable(),
  createdAt: z.string(),
  emailId: z.string().nullable(),
  emailReceivedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type JobSummary = z.infer<typeof jobSummarySchema>;

export const statusHistoryEntrySchema = z.object({
  id: z.number().int(),
  status: jobStatusSchema,
  note: z.string().nullable(),
  changedAt: z.string(),
});
export type StatusHistoryEntry = z.infer<typeof statusHistoryEntrySchema>;

export const jobDetailSchema = jobSummarySchema.extend({
  applyEmail: z.string().nullable(),
  draftId: z.string().nullable(),
  notes: z.string().nullable(),
  history: z.array(statusHistoryEntrySchema),
});
export type JobDetail = z.infer<typeof jobDetailSchema>;

/** Filters shared by jobs.list and jobs.exportCsv. */
export const jobFiltersSchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.array(jobStatusSchema).max(7).optional(),
  source: z.array(z.string().max(50)).max(20).optional(),
  company: z.array(z.string().max(200)).max(50).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type JobFilters = z.infer<typeof jobFiltersSchema>;

export const jobListInputSchema = jobFiltersSchema.extend({
  sort: z.enum(["created_at", "posted_date", "company", "title", "status"]).default("created_at"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z.string().max(500).optional(),
});

export const jobListOutputSchema = z.object({
  items: z.array(jobSummarySchema),
  nextCursor: z.string().nullable(),
});

export const jobIdInputSchema = z.object({ id: uuidSchema });

export const jobCreateInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(200),
  location: z.string().trim().max(200).optional(),
  link: z.string().trim().url().max(2000).optional(),
  applyEmail: z.string().trim().email().max(320).optional(),
  source: jobSourceSchema.default("other"),
  postedDate: isoDateSchema.optional(),
  notes: z.string().max(10_000).optional(),
});

export const jobUpdateInputSchema = jobIdInputSchema.extend({
  title: z.string().trim().min(1).max(200).optional(),
  company: z.string().trim().min(1).max(200).optional(),
  location: z.string().trim().max(200).nullable().optional(),
  link: z.string().trim().url().max(2000).nullable().optional(),
  applyEmail: z.string().trim().email().max(320).nullable().optional(),
  postedDate: isoDateSchema.nullable().optional(),
  notes: z.string().max(10_000).nullable().optional(),
});

export const jobUpdateStatusInputSchema = jobIdInputSchema.extend({
  status: jobStatusSchema,
  note: z.string().max(2000).optional(),
});

export const jobUpdateStatusOutputSchema = z.object({
  job: jobSummarySchema,
  history: statusHistoryEntrySchema.nullable(),
});

export const jobDeleteOutputSchema = z.object({ id: uuidSchema, deleted: z.literal(true) });

export const jobStatsOutputSchema = z.object({
  total: z.number().int(),
  byStatus: z.record(jobStatusSchema, z.number().int()),
});

export const jobExportCsvInputSchema = jobFiltersSchema;
export const jobExportCsvOutputSchema = z.object({
  filename: z.string(),
  csv: z.string(),
});

export const emailListInputSchema = z.object({
  status: z.enum(["ok", "skipped", "failed"]).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().max(500).optional(),
});

export const emailListOutputSchema = z.object({
  items: z.array(
    z.object({
      emailId: z.string(),
      status: z.enum(["ok", "skipped", "failed"]),
      error: z.string().nullable(),
      processedAt: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

/** Manual sync (task 9). Only ids, timestamps, counts, state and class names. */
const syncIsoStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T/, "expected ISO-8601 timestamp")
  .refine((value) => Number.isFinite(Date.parse(value)), "expected ISO-8601 timestamp");

const syncCountSchema = z.number().int().nonnegative();

export const syncStateSchema = z.enum(["idle", "queued", "running", "done", "failed"]);
export type SyncState = z.infer<typeof syncStateSchema>;

export const syncStatusSchema = z
  .object({
    state: syncStateSchema,
    requestId: z.string().max(100).nullable(),
    queuedAt: syncIsoStringSchema.nullable(),
    startedAt: syncIsoStringSchema.nullable(),
    finishedAt: syncIsoStringSchema.nullable(),
    runId: z.string().max(100).nullable(),
    fetched: syncCountSchema,
    retried: syncCountSchema,
    skippedByFilter: syncCountSchema,
    skippedByLlm: syncCountSchema,
    llmFailed: syncCountSchema,
    jobsInserted: syncCountSchema,
    jobsUpdated: syncCountSchema,
    lastErrorClass: z.string().max(200).nullable(),
  })
  .strict();
export type SyncStatus = z.infer<typeof syncStatusSchema>;

export const syncRequestOutputSchema = z
  .object({
    queued: z.boolean(),
    reason: z.enum(["queued", "already_queued", "redis_unavailable"]),
    requestId: z.string().nullable(),
  })
  .strict();

export type SyncRequestOutput = z.infer<typeof syncRequestOutputSchema>;

export const syncStatusOutputSchema = z
  .object({ available: z.boolean(), status: syncStatusSchema.nullable() })
  .strict();
export type SyncStatusOutput = z.infer<typeof syncStatusOutputSchema>;

/** Gmail drafts (task 10): input is only a job id; all text is server-built. */
export const draftJobIdInputSchema = z.object({ jobId: uuidSchema });

export const draftPreviewOutputSchema = z.object({
  to: z.string(),
  subject: z.string(),
  body: z.string(),
  available: z.boolean(),
});
export type DraftPreviewOutput = z.infer<typeof draftPreviewOutputSchema>;

export const draftCreateOutputSchema = z.object({
  created: z.boolean(),
  draftId: z.string().min(1),
});
export type DraftCreateOutput = z.infer<typeof draftCreateOutputSchema>;

export const metaHealthOutputSchema = z.object({
  status: z.literal("ok"),
  time: z.string(),
});

export const metaEnumsOutputSchema = z.object({
  statuses: z.array(jobStatusSchema),
  sources: z.array(jobSourceSchema),
});
