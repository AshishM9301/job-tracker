import { initTRPC } from "@trpc/server";

/**
 * v1 has no auth: the app is bound to 127.0.0.1 and Postgres is unpublished.
 * Any non-local deployment must add authentication here first.
 */
export async function createTRPCContext() {
  return {};
}

type Context = Awaited<ReturnType<typeof createTRPCContext>>;

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;
