import type { JobStatus } from "@/server/trpc/contracts";

/** Static class map: no dynamic Tailwind class construction. */
const STATUS_CLASSES: Record<JobStatus, string> = {
  new: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  saved: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  applied: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  screening: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  interview: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
  offer: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  rejected: "bg-neutral-200 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200",
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_CLASSES[status]}`}
    >
      {status}
    </span>
  );
}
