import Link from "next/link";

import { formatDateTimeUtc } from "@/lib/format";
import type { JobListDir, JobListSort } from "@/lib/job-list-params";
import { sourceEmailUrl } from "@/lib/source-email";
import type { JobSummary } from "@/server/trpc/contracts";

import { JobStatusBadge } from "./JobStatusBadge";

export type SortableColumn = "title" | "company" | "status" | "created_at";

const addedFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function formatAdded(iso: string): string {
  return addedFormatter.format(new Date(iso));
}

const headClass =
  "px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400";
const cellClass = "px-3 py-2 text-sm text-neutral-800 dark:text-neutral-200";

interface SortableHeaderProps {
  label: string;
  column: SortableColumn;
  sort: JobListSort;
  dir: JobListDir;
  onSort: (column: SortableColumn) => void;
}

function SortableHeader({ label, column, sort, dir, onSort }: SortableHeaderProps) {
  const active = sort === column;
  return (
    <th scope="col" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"} className={headClass}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400"
      >
        {label}
        {active ? <span aria-hidden="true">{dir === "asc" ? " ↑" : " ↓"}</span> : null}
      </button>
    </th>
  );
}

function SourceEmailCell({ emailId }: { emailId: string | null }) {
  const url = sourceEmailUrl(emailId);
  if (!url) return <span className="text-neutral-400">—</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="text-blue-700 hover:underline dark:text-blue-300"
    >
      Open
    </a>
  );
}

interface JobsTableProps {
  jobs: JobSummary[];
  sort: JobListSort;
  dir: JobListDir;
  onSort: (column: SortableColumn) => void;
}

export function JobsTable({ jobs, sort, dir, onSort }: JobsTableProps) {
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
      <table className="min-w-full divide-y divide-neutral-200 dark:divide-neutral-800">
        <thead className="bg-neutral-50 dark:bg-neutral-900">
          <tr>
            <SortableHeader label="Title" column="title" sort={sort} dir={dir} onSort={onSort} />
            <SortableHeader label="Company" column="company" sort={sort} dir={dir} onSort={onSort} />
            <th scope="col" className={headClass}>Location</th>
            <th scope="col" className={headClass}>Source</th>
            <SortableHeader label="Status" column="status" sort={sort} dir={dir} onSort={onSort} />
            <th scope="col" className={headClass}>Link</th>
            <th scope="col" className={headClass}>Source email</th>
            <th scope="col" className={headClass}>Received</th>
            <SortableHeader label="Added" column="created_at" sort={sort} dir={dir} onSort={onSort} />
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {jobs.map((job) => (
            <tr key={job.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/50">
              <td className={cellClass}>
                <Link href={`/jobs/${job.id}`} className="hover:underline">
                  {job.title}
                </Link>
              </td>
              <td className={cellClass}>{job.company}</td>
              <td className={cellClass}>{job.location ?? "—"}</td>
              <td className={cellClass}>{job.source}</td>
              <td className={cellClass}>
                <JobStatusBadge status={job.status} />
              </td>
              <td className={cellClass}>
                {job.link ? (
                  <a
                    href={job.link}
                    target="_blank"
                    rel="noreferrer noopener"
                    title={job.link}
                    className="block max-w-[14rem] truncate text-blue-700 hover:underline dark:text-blue-300"
                  >
                    {job.link}
                  </a>
                ) : (
                  <span className="text-neutral-400">—</span>
                )}
              </td>
              <td className={cellClass}>
                <SourceEmailCell emailId={job.emailId} />
              </td>
              <td className={cellClass}>
                {job.emailReceivedAt ? (
                  formatDateTimeUtc(job.emailReceivedAt)
                ) : (
                  <span className="text-neutral-400">—</span>
                )}
              </td>
              <td className={cellClass}>{formatAdded(job.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
