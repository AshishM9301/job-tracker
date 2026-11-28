/**
 * jobs router — CONTRACT ONLY.
 * Every procedure throws NOT_IMPLEMENTED until NOTES.md tasks 5–7.
 * Do not add query logic here during the skeleton phase.
 */
import { TRPCError } from "@trpc/server";

import {
  jobCreateInputSchema,
  jobDeleteOutputSchema,
  jobDetailSchema,
  jobExportCsvInputSchema,
  jobExportCsvOutputSchema,
  jobIdInputSchema,
  jobListInputSchema,
  jobListOutputSchema,
  jobStatsOutputSchema,
  jobSummarySchema,
  jobUpdateInputSchema,
  jobUpdateStatusInputSchema,
  jobUpdateStatusOutputSchema,
} from "../contracts";
import { publicProcedure, router } from "../trpc";

function notImplemented(procedure: string): never {
  throw new TRPCError({
    code: "NOT_IMPLEMENTED",
    message: `${procedure} is not implemented yet — see NOTES.md`,
  });
}

export const jobsRouter = router({
  list: publicProcedure
    .input(jobListInputSchema)
    .output(jobListOutputSchema)
    .query(() => notImplemented("jobs.list")),

  byId: publicProcedure
    .input(jobIdInputSchema)
    .output(jobDetailSchema)
    .query(() => notImplemented("jobs.byId")),

  create: publicProcedure
    .input(jobCreateInputSchema)
    .output(jobSummarySchema)
    .mutation(() => notImplemented("jobs.create")),

  update: publicProcedure
    .input(jobUpdateInputSchema)
    .output(jobSummarySchema)
    .mutation(() => notImplemented("jobs.update")),

  updateStatus: publicProcedure
    .input(jobUpdateStatusInputSchema)
    .output(jobUpdateStatusOutputSchema)
    .mutation(() => notImplemented("jobs.updateStatus")),

  delete: publicProcedure
    .input(jobIdInputSchema)
    .output(jobDeleteOutputSchema)
    .mutation(() => notImplemented("jobs.delete")),

  stats: publicProcedure.output(jobStatsOutputSchema).query(() => notImplemented("jobs.stats")),

  exportCsv: publicProcedure
    .input(jobExportCsvInputSchema)
    .output(jobExportCsvOutputSchema)
    .mutation(() => notImplemented("jobs.exportCsv")),
});
