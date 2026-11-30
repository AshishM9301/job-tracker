/**
 * Draft router. No client-supplied subject/body, no send path. Only class
 * names are logged; Gmail, SQL, file and token details never leave here.
 */
import { TRPCError } from "@trpc/server";

import { DraftInputError } from "@/lib/drafts";
import { createDraftForJob } from "../../drafts/create";
import { DraftApiError, DraftTokenError, DraftTransportError } from "../../drafts/gmail";
import { getDraftPreview } from "../../drafts/preview";

import {
  draftCreateOutputSchema,
  draftJobIdInputSchema,
  draftPreviewOutputSchema,
} from "../contracts";
import { publicProcedure, router } from "../trpc";

async function run<T>(procedure: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error(`[${procedure}] ${error instanceof Error ? error.name : "UnknownError"}`);
    if (error instanceof DraftInputError) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "This job has no application email." });
    }
    if (error instanceof DraftTokenError) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Draft creation is not configured on this machine.",
      });
    }
    if (error instanceof DraftTransportError || error instanceof DraftApiError) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Please try again.",
      });
    }
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Something went wrong. Please try again.",
    });
  }
}

export const draftsRouter = router({
  preview: publicProcedure
    .input(draftJobIdInputSchema)
    .output(draftPreviewOutputSchema)
    .query(({ input }) => run("drafts.preview", () => getDraftPreview(input.jobId))),

  create: publicProcedure
    .input(draftJobIdInputSchema)
    .output(draftCreateOutputSchema)
    .mutation(({ input }) => run("drafts.create", () => createDraftForJob(input.jobId))),
});
