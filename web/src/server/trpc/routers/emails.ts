/**
 * emails router — CONTRACT ONLY.
 * Exposes processed_emails metadata (ids, status, truncated error). Never bodies.
 */
import { TRPCError } from "@trpc/server";

import { emailListInputSchema, emailListOutputSchema } from "../contracts";
import { publicProcedure, router } from "../trpc";

export const emailsRouter = router({
  list: publicProcedure
    .input(emailListInputSchema)
    .output(emailListOutputSchema)
    .query(() => {
      throw new TRPCError({
        code: "NOT_IMPLEMENTED",
        message: "emails.list is not implemented yet — see NOTES.md",
      });
    }),
});
