/** Server-side preview: the same builder as create, plus token availability. */
import { TRPCError } from "@trpc/server";

import { buildDraft, isValidApplyEmail } from "@/lib/drafts";

import type { DraftPreviewOutput } from "../trpc/contracts";
import { loadDraftJob, type DraftJobRecord } from "./create";
import { composeTokenExists } from "./gmail";

export interface PreviewDeps {
  loadJob?: (jobId: string) => Promise<DraftJobRecord | null>;
  tokenExists?: () => Promise<boolean>;
}

export async function getDraftPreview(
  jobId: string,
  deps: PreviewDeps = {},
): Promise<DraftPreviewOutput> {
  const job = await (deps.loadJob ?? loadDraftJob)(jobId);
  if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
  if (!isValidApplyEmail(job.applyEmail)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This job has no application email." });
  }

  const preview = buildDraft({
    title: job.title,
    company: job.company,
    location: job.location,
    link: job.link,
    applyEmail: job.applyEmail as string,
  });
  // Existence only; the compose token file is never read here.
  const available = await (deps.tokenExists ?? composeTokenExists)();
  return { ...preview, available };
}
