/**
 * jobs router. Tasks 5 and 7 implement list/stats/exportCsv here as thin
 * wrappers over the read-only query module. Mutations remain stubs.
 */
import { TRPCError } from "@trpc/server";

import { getJobById } from "../../jobs/detail";
import { updateJob, updateJobStatus } from "../../jobs/mutations";
import { exportJobsCsv, getJobStats, listJobs } from "../../jobs/queries";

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

/** Preserve tRPC errors; never expose SQL or connection details. */
async function run<T>(procedure: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`[${procedure}] ${name}`);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Something went wrong. Please try again.",
    });
  }
}

export const jobsRouter = router({
  list: publicProcedure
    .input(jobListInputSchema)
    .output(jobListOutputSchema)
    .query(({ input }) => run("jobs.list", () => listJobs(input))),

  byId: publicProcedure
    .input(jobIdInputSchema)
    .output(jobDetailSchema)
    .query(({ input }) => run("jobs.byId", () => getJobById(input.id))),

  create: publicProcedure
    .input(jobCreateInputSchema)
    .output(jobSummarySchema)
    .mutation(() => notImplemented("jobs.create")),

  update: publicProcedure
    .input(jobUpdateInputSchema)
    .output(jobSummarySchema)
    .mutation(({ input }) => run("jobs.update", () => updateJob(input))),

  updateStatus: publicProcedure
    .input(jobUpdateStatusInputSchema)
    .output(jobUpdateStatusOutputSchema)
    .mutation(({ input }) => run("jobs.updateStatus", () => updateJobStatus(input))),

  delete: publicProcedure
    .input(jobIdInputSchema)
    .output(jobDeleteOutputSchema)
    .mutation(() => notImplemented("jobs.delete")),

  stats: publicProcedure
    .output(jobStatsOutputSchema)
    .query(() => run("jobs.stats", getJobStats)),

  exportCsv: publicProcedure
    .input(jobExportCsvInputSchema)
    .output(jobExportCsvOutputSchema)
    .mutation(({ input }) => run("jobs.exportCsv", () => exportJobsCsv(input))),
});
