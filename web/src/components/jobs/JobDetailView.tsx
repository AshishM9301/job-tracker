"use client";

import Link from "next/link";

import { formatDateOnly, formatDateTimeUtc } from "@/lib/format";
import { sourceEmailUrl } from "@/lib/source-email";
import { trpc } from "@/lib/trpc";
import { trpcErrorCode } from "@/lib/trpc-error";

import { JobStatusBadge } from "./JobStatusBadge";
import { NotesEditor } from "./NotesEditor";
import { StatusHistoryTimeline } from "./StatusHistoryTimeline";
import { StatusUpdateForm } from "./StatusUpdateForm";

const buttonClass =
  "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400";

function DetailSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4">
      <div className="h-8 w-2/3 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
      <div className="h-40 animate-pulse rounded-lg bg-neutral-200 dark:bg-neutral-800" />
      <span className="sr-only">Loading job…</span>
    </div>
  );
}

export function JobDetailView({ jobId }: { jobId: string }) {
  const query = trpc.jobs.byId.useQuery({ id: jobId }, { retry: false });

  if (query.isPending) return <DetailSkeleton />;

  if (query.isError) {
    const missing = trpcErrorCode(query.error) === "NOT_FOUND";
    return (
      <section className="space-y-3 rounded-lg border border-neutral-200 p-6 dark:border-neutral-800">
        <h1 className="text-xl font-semibold">{missing ? "Job not found" : "Could not load this job"}</h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {missing
            ? "The job does not exist or is no longer available."
            : "Something went wrong. Please try again."}
        </p>
        <div className="flex gap-2">
          <Link href="/" className={buttonClass}>
            Back to jobs
          </Link>
          {!missing && (
            <button type="button" className={buttonClass} onClick={() => void query.refetch()}>
              Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  const job = query.data;
  if (!job) return <DetailSkeleton />;

  const sourceUrl = sourceEmailUrl(job.emailId);

  return (
    <div className="space-y-5">
      <Link
        href="/"
        className="inline-block text-sm text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-300 dark:focus-visible:outline-blue-400"
      >
        ← Back to jobs
      </Link>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{job.title}</h1>
          <JobStatusBadge status={job.status} />
        </div>
        <p className="text-neutral-700 dark:text-neutral-300">
          {job.company}
          {job.location ? ` · ${job.location}` : ""}
        </p>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Source</dt>
            <dd>{job.source}</dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Added</dt>
            <dd>
              <time dateTime={job.createdAt}>{formatDateTimeUtc(job.createdAt)}</time>
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Email received</dt>
            <dd>
              {job.emailReceivedAt ? (
                <time dateTime={job.emailReceivedAt}>
                  {formatDateTimeUtc(job.emailReceivedAt)}
                </time>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Applied</dt>
            <dd>
              {job.appliedAt ? (
                <time dateTime={job.appliedAt}>{formatDateTimeUtc(job.appliedAt)}</time>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Updated</dt>
            <dd>
              <time dateTime={job.updatedAt}>{formatDateTimeUtc(job.updatedAt)}</time>
            </dd>
          </div>
          {job.postedDate !== null && (
            <div>
              <dt className="text-neutral-500 dark:text-neutral-400">Posted</dt>
              <dd>{formatDateOnly(job.postedDate)}</dd>
            </div>
          )}
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Posting</dt>
            <dd>
              {job.link ? (
                <a
                  href={job.link}
                  target="_blank"
                  rel="noreferrer noopener"
                  title={job.link}
                  className="block max-w-md truncate text-blue-700 hover:underline dark:text-blue-300"
                >
                  {job.link}
                </a>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Apply email</dt>
            <dd className="break-all">{job.applyEmail ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Email id</dt>
            <dd className="max-w-md truncate font-mono text-xs" title={job.emailId ?? undefined}>
              {job.emailId ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500 dark:text-neutral-400">Source email</dt>
            <dd>
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-700 hover:underline dark:text-blue-300"
                >
                  Open in Gmail
                </a>
              ) : (
                "—"
              )}
            </dd>
          </div>
        </dl>
      </header>

      <StatusUpdateForm job={job} />
      <NotesEditor jobId={job.id} initialNotes={job.notes} />

      <section className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-sm font-semibold">Status history</h2>
        <StatusHistoryTimeline history={job.history} />
      </section>
    </div>
  );
}
