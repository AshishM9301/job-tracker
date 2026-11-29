import { formatDateTimeUtc } from "@/lib/format";
import type { StatusHistoryEntry } from "@/server/trpc/contracts";

import { JobStatusBadge } from "./JobStatusBadge";

/** Renders entries in the server's changed_at order; no re-sorting here. */
export function StatusHistoryTimeline({ history }: { history: StatusHistoryEntry[] }) {
  return (
    <ol className="space-y-3 border-l-2 border-neutral-200 pl-4 dark:border-neutral-700">
      {history.length === 0 ? (
        <li className="text-sm text-neutral-500 dark:text-neutral-400">No status history yet.</li>
      ) : (
        history.map((entry) => (
          <li key={entry.id} className="relative">
            <span className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full bg-neutral-400 dark:bg-neutral-500" aria-hidden="true" />
            <div className="flex flex-wrap items-center gap-2">
              <JobStatusBadge status={entry.status} />
              <time
                dateTime={entry.changedAt}
                className="text-xs text-neutral-500 dark:text-neutral-400"
              >
                {formatDateTimeUtc(entry.changedAt)}
              </time>
            </div>
            {entry.note && (
              <p className="mt-1 text-sm text-neutral-700 dark:text-neutral-300">{entry.note}</p>
            )}
          </li>
        ))
      )}
    </ol>
  );
}
