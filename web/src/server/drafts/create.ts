/**
 * Draft orchestration. Only `draft_id` and `updated_at` are ever written; the
 * template is built server-side, and concurrent clicks for one job share a
 * single in-flight operation.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";

import { buildDraft, isValidApplyEmail, type DraftPreview } from "@/lib/drafts";

import { getDb } from "../db/client";
import { jobs } from "../db/schema";
import { createGmailDraft } from "./gmail";

export type DraftJobRecord = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  link: string | null;
  applyEmail: string | null;
  draftId: string | null;
};

export type DraftResult = { created: boolean; draftId: string };

export interface CreateDraftDeps {
  loadJob?: (jobId: string) => Promise<DraftJobRecord | null>;
  create?: (preview: DraftPreview) => Promise<string>;
  updateDraftId?: (jobId: string, draftId: string) => Promise<string | null>;
  reReadDraftId?: (jobId: string) => Promise<string | null>;
}

export async function loadDraftJob(jobId: string): Promise<DraftJobRecord | null> {
  const [row] = await getDb()
    .select({
      id: jobs.id,
      title: jobs.title,
      company: jobs.company,
      location: jobs.location,
      link: jobs.link,
      applyEmail: jobs.applyEmail,
      draftId: jobs.draftId,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  return row ?? null;
}

async function defaultUpdateDraftId(jobId: string, draftId: string): Promise<string | null> {
  const [row] = await getDb()
    .update(jobs)
    .set({ draftId, updatedAt: new Date() })
    .where(and(eq(jobs.id, jobId), isNull(jobs.draftId)))
    .returning({ draftId: jobs.draftId });
  return row?.draftId ?? null;
}

async function defaultReReadDraftId(jobId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ draftId: jobs.draftId })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  return row?.draftId ?? null;
}

function notFound(): TRPCError {
  return new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
}

function noApplyEmail(): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message: "This job has no application email." });
}

async function runCreate(jobId: string, deps: CreateDraftDeps): Promise<DraftResult> {
  const job = await (deps.loadJob ?? loadDraftJob)(jobId);
  if (!job) throw notFound();
  if (job.draftId) return { created: false, draftId: job.draftId };
  if (!isValidApplyEmail(job.applyEmail)) throw noApplyEmail();

  const preview = buildDraft({
    title: job.title,
    company: job.company,
    location: job.location,
    link: job.link,
    applyEmail: job.applyEmail as string,
  });
  const draftId = await (deps.create ?? createGmailDraft)(preview);
  const stored = await (deps.updateDraftId ?? defaultUpdateDraftId)(jobId, draftId);
  if (stored === null) {
    // Lost race: never overwrite or delete an existing draft id.
    const current = await (deps.reReadDraftId ?? defaultReReadDraftId)(jobId);
    return { created: false, draftId: current ?? draftId };
  }
  return { created: true, draftId };
}

const inFlight = new Map<string, Promise<DraftResult>>();

export async function createDraftForJob(
  jobId: string,
  deps: CreateDraftDeps = {},
): Promise<DraftResult> {
  const pending = inFlight.get(jobId);
  if (pending) return pending;
  const task = runCreate(jobId, deps);
  inFlight.set(jobId, task);
  try {
    return await task;
  } finally {
    inFlight.delete(jobId);
  }
}
