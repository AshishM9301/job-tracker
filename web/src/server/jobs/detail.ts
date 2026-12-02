/** Job detail read: the job plus its status history in changed_at order. */
import { TRPCError } from "@trpc/server";
import { asc, eq } from "drizzle-orm";

import { getDb } from "../db/client";
import { jobs, processedEmails, statusHistory } from "../db/schema";
import type { JobDetail } from "../trpc/contracts";
import { toJobDetail, toStatusHistoryEntry } from "./map";

export async function getJobById(id: string): Promise<JobDetail> {
  const db = getDb();
  const [row] = await db
    .select({
      id: jobs.id,
      title: jobs.title,
      company: jobs.company,
      location: jobs.location,
      link: jobs.link,
      applyEmail: jobs.applyEmail,
      source: jobs.source,
      postedDate: jobs.postedDate,
      emailId: jobs.emailId,
      status: jobs.status,
      notes: jobs.notes,
      dedupeKey: jobs.dedupeKey,
      createdAt: jobs.createdAt,
      updatedAt: jobs.updatedAt,
      appliedAt: jobs.appliedAt,
      draftId: jobs.draftId,
      receivedAt: processedEmails.receivedAt,
    })
    .from(jobs)
    .leftJoin(processedEmails, eq(jobs.emailId, processedEmails.emailId))
    .where(eq(jobs.id, id))
    .limit(1);
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
  }
  const historyRows = await db
    .select()
    .from(statusHistory)
    .where(eq(statusHistory.jobId, id))
    .orderBy(asc(statusHistory.changedAt), asc(statusHistory.id));
  return toJobDetail(row, historyRows.map(toStatusHistoryEntry), row.receivedAt);
}
