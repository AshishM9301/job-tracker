/**
 * Jobs table view. The client component needs useSearchParams, so it lives
 * behind a Suspense boundary (also required by `next build`).
 */
import { Suspense } from "react";

import { JobsView } from "@/components/jobs/JobsView";

function TableFallback() {
  return (
    <div aria-busy="true" className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="h-8 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
      ))}
    </div>
  );
}

export default function JobsPage() {
  return (
    <section className="space-y-3">
      <h1 className="text-2xl font-semibold tracking-tight">Jobs</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Search, filter, sort and export the jobs collected by the tracker.
      </p>
      <Suspense fallback={<TableFallback />}>
        <JobsView />
      </Suspense>
    </section>
  );
}
