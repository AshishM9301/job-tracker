"use client";

import Link from "next/link";

import { formatDayUtc } from "@/lib/format";
import { isJobStatus, JOB_STATUS_ORDER } from "@/lib/job-status";
import type { JobStatus, JobSummary } from "@/server/trpc/contracts";

interface JobCardProps {
  job: JobSummary;
  disabled: boolean;
  onDragStart: (id: string, from: JobStatus) => void;
  onDragEnd: () => void;
  onMove: (id: string, to: JobStatus) => void;
}

/** One draggable kanban card; the select is the keyboard/touch path. */
export function JobCard({ job, disabled, onDragStart, onDragEnd, onMove }: JobCardProps) {
  return (
    <article
      draggable={!disabled}
      onDragStart={(event) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData("text/plain", job.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart(job.id, job.status);
      }}
      onDragEnd={onDragEnd}
      className="rounded-md border border-neutral-200 bg-white p-3 text-sm shadow-sm dark:border-neutral-700 dark:bg-neutral-900"
    >
      <Link
        href={`/jobs/${job.id}`}
        draggable={false}
        className="block break-words font-medium text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-300 dark:focus-visible:outline-blue-400"
      >
        {job.title}
      </Link>
      <p className="mt-1 text-neutral-700 dark:text-neutral-300">{job.company}</p>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        {job.location ?? "No location"}
      </p>
      <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
        {job.source} · {formatDayUtc(job.createdAt)}
      </p>
      <label className="mt-2 block">
        <span className="sr-only">Move {job.title} to another status</span>
        <select
          aria-label={`Move ${job.title} to another status`}
          value={job.status}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            if (!isJobStatus(next) || next === job.status) return;
            onMove(job.id, next);
          }}
          className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs capitalize text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100 dark:focus-visible:outline-blue-400"
        >
          {JOB_STATUS_ORDER.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
      </label>
    </article>
  );
}
