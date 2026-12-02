/** Explicit row → contract mapping. No SQL or connection detail escapes. */
import type { JobRow, StatusHistoryRow } from "../db/schema";
import type { JobDetail, JobSummary, StatusHistoryEntry } from "../trpc/contracts";

export function toJobSummary(row: JobRow, emailReceivedAt: Date | null = null): JobSummary {
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    location: row.location,
    link: row.link,
    source: row.source,
    status: row.status,
    postedDate: row.postedDate,
    appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    emailId: row.emailId,
    emailReceivedAt: emailReceivedAt ? emailReceivedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toStatusHistoryEntry(row: StatusHistoryRow): StatusHistoryEntry {
  return {
    id: row.id,
    status: row.status,
    note: row.note,
    changedAt: row.changedAt.toISOString(),
  };
}

export function toJobDetail(
  row: JobRow,
  history: readonly StatusHistoryEntry[],
  emailReceivedAt: Date | null = null,
): JobDetail {
  return {
    ...toJobSummary(row, emailReceivedAt),
    applyEmail: row.applyEmail,
    draftId: row.draftId,
    notes: row.notes,
    history: [...history],
  };
}
