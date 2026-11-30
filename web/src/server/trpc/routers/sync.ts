/** Manual sync router. Redis outages are normal results, never TRPCErrors. */
import { TRPCError } from "@trpc/server";

import { requestSync } from "../../sync/client";
import { readSyncStatus } from "../../sync/status";

import { syncRequestOutputSchema, syncStatusOutputSchema } from "../contracts";
import { publicProcedure, router } from "../trpc";

/** Same class-name-only error wrapper as jobs.ts; no SQL/Redis details escape. */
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

export const syncRouter = router({
  request: publicProcedure
    .output(syncRequestOutputSchema)
    .mutation(() => run("sync.request", requestSync)),

  status: publicProcedure
    .output(syncStatusOutputSchema)
    .query(() => run("sync.status", readSyncStatus)),
});
