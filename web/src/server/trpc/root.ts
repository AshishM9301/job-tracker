import { emailsRouter } from "./routers/emails";
import { jobsRouter } from "./routers/jobs";
import { metaRouter } from "./routers/meta";
import { router } from "./trpc";

export const appRouter = router({
  jobs: jobsRouter,
  emails: emailsRouter,
  meta: metaRouter,
});

export type AppRouter = typeof appRouter;
