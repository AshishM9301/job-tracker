import { draftsRouter } from "./routers/drafts";
import { emailsRouter } from "./routers/emails";
import { jobsRouter } from "./routers/jobs";
import { metaRouter } from "./routers/meta";
import { syncRouter } from "./routers/sync";
import { router } from "./trpc";

export const appRouter = router({
  jobs: jobsRouter,
  drafts: draftsRouter,
  emails: emailsRouter,
  meta: metaRouter,
  sync: syncRouter,
});

export type AppRouter = typeof appRouter;
