/** Job detail read: the job plus its status history in changed_at order. */
import { TRPCError } from "@trpc/server";
import { asc, eq } from "drizzle-orm";

import { getDb } from "../db/client";
import { jobs, statusHistory } from "../db/schema";
import type { JobDetail } from "../trpc/contracts";
import { toJobDetail, toStatusHistoryEntry } from "./map";

export async function getJobById(id: string): Promise<JobDetail> {
  const db = getDb();
  const [row] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
  }
  const historyRows = await db
    .select()
    .from(statusHistory)
    .where(eq(statusHistory.jobId, id))
    .orderBy(asc(statusHistory.changedAt), asc(statusHistory.id));
  return toJobDetail(row, historyRows.map(toStatusHistoryEntry));
}
