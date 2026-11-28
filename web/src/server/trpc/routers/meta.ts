/**
 * meta router — the only procedures that work in the skeleton.
 * health is intentionally DB-free; task 2 adds a real database probe.
 */
import { JOB_SOURCES, jobStatusSchema, metaEnumsOutputSchema, metaHealthOutputSchema } from "../contracts";
import { publicProcedure, router } from "../trpc";

export const metaRouter = router({
  health: publicProcedure.output(metaHealthOutputSchema).query(() => ({
    status: "ok" as const,
    time: new Date().toISOString(),
  })),

  enums: publicProcedure.output(metaEnumsOutputSchema).query(() => ({
    statuses: jobStatusSchema.options,
    sources: [...JOB_SOURCES],
  })),
});
