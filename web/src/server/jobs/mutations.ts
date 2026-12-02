/** Transactional user-owned field and status mutations. */
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type { z } from "zod";

import { getDb } from "../db/client";
import { jobs, processedEmails, statusHistory } from "../db/schema";
import type {
  jobUpdateInputSchema,
  jobUpdateStatusInputSchema,
  JobSummary,
  StatusHistoryEntry,
} from "../trpc/contracts";
import { isUniqueViolation } from "./errors";
import { toJobSummary, toStatusHistoryEntry } from "./map";
import { buildJobPatch } from "./patch";

type UpdateInput = z.infer<typeof jobUpdateInputSchema>;
type UpdateStatusInput = z.infer<typeof jobUpdateStatusInputSchema>;

interface UpdateStatusResult {
  job: JobSummary;
  history: StatusHistoryEntry | null;
}

function notFound(): TRPCError {
  return new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
}

/** Update only user-owned fields; status, history and applied_at stay untouched. */
export async function updateJob(input: UpdateInput): Promise<JobSummary> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(jobs)
      .where(eq(jobs.id, input.id))
      .limit(1)
      .for("update");
    if (!current) throw notFound();

    const [ledger] = current.emailId
      ? await tx
          .select({ receivedAt: processedEmails.receivedAt })
          .from(processedEmails)
          .where(eq(processedEmails.emailId, current.emailId))
          .limit(1)
      : [];
    const emailReceivedAt = ledger?.receivedAt ?? null;

    const patch = buildJobPatch(input, current);
    if (Object.keys(patch).length === 0) return toJobSummary(current, emailReceivedAt);

    try {
      const [updated] = await tx
        .update(jobs)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(jobs.id, input.id))
        .returning();
      if (!updated) throw notFound();
      return toJobSummary(updated, emailReceivedAt);
    } catch (error) {
      if (isUniqueViolation(error, "jobs_link_unique")) {
        throw new TRPCError({ code: "CONFLICT", message: "Another job already uses this link." });
      }
      throw error;
    }
  });
}

/** Change status and append exactly one history row when it is a real change. */
export async function updateJobStatus(input: UpdateStatusInput): Promise<UpdateStatusResult> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(jobs)
      .where(eq(jobs.id, input.id))
      .limit(1)
      .for("update");
    if (!current) throw notFound();

    const [ledger] = current.emailId
      ? await tx
          .select({ receivedAt: processedEmails.receivedAt })
          .from(processedEmails)
          .where(eq(processedEmails.emailId, current.emailId))
          .limit(1)
      : [];
    const emailReceivedAt = ledger?.receivedAt ?? null;

    if (current.status === input.status) {
      return { job: toJobSummary(current, emailReceivedAt), history: null };
    }

    const now = new Date();
    const appliedAt =
      input.status === "applied" && current.appliedAt === null ? now : current.appliedAt;
    const [updated] = await tx
      .update(jobs)
      .set({ status: input.status, appliedAt, updatedAt: now })
      .where(eq(jobs.id, input.id))
      .returning();
    if (!updated) throw notFound();

    const note = input.note?.trim() ? input.note.trim() : null;
    const [historyRow] = await tx
      .insert(statusHistory)
      .values({ jobId: input.id, status: input.status, note, changedAt: now })
      .returning();
    if (!historyRow) throw new Error("Status history insert returned no row.");

    return { job: toJobSummary(updated, emailReceivedAt), history: toStatusHistoryEntry(historyRow) };
  });
}
