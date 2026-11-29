"use client";

import { useState, type DragEvent } from "react";

import { boardListInput } from "@/lib/board";
import { trpc } from "@/lib/trpc";
import { JobStatusBadge } from "@/components/jobs/JobStatusBadge";
import type { JobStatus } from "@/server/trpc/contracts";

import { JobCard } from "./JobCard";

interface BoardColumnProps {
  status: JobStatus;
  statCount: number | undefined;
  disabled: boolean;
  dragSource: JobStatus | null;
  onDragStart: (id: string, from: JobStatus) => void;
  onDragEnd: () => void;
  onMove: (id: string, to: JobStatus) => void;
}

const buttonClass =
  "rounded-md border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400";

/** A single status column with its own 100-row jobs.list query. */
export function BoardColumn({
  status,
  statCount,
  disabled,
  dragSource,
  onDragStart,
  onDragEnd,
  onMove,
}: BoardColumnProps) {
  const query = trpc.jobs.list.useQuery(boardListInput(status));
  const [enterDepth, setEnterDepth] = useState(0);
  const jobs = query.data?.items ?? [];
  const dropAllowed = dragSource !== null && dragSource !== status && !disabled;
  const highlighted = dropAllowed && enterDepth > 0;
  const capped =
    Boolean(query.data?.nextCursor) || (statCount !== undefined && statCount > jobs.length);

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropAllowed) setEnterDepth((depth) => (depth === 0 ? 1 : depth));
  };
  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!dropAllowed) return;
    event.preventDefault();
    setEnterDepth((depth) => depth + 1);
  };
  const handleDragLeave = () => setEnterDepth((depth) => Math.max(0, depth - 1));
  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setEnterDepth(0);
    const id = event.dataTransfer.getData("text/plain");
    // Same-column drops are ignored in the UI; no API call is made.
    if (!id || dragSource === status) return;
    onMove(id, status);
    onDragEnd();
  };

  return (
    <section
      aria-label={`${status} column`}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex w-72 shrink-0 flex-col rounded-lg border p-3 transition-colors ${
        highlighted
          ? "border-blue-500 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/30"
          : "border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900/50"
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <JobStatusBadge status={status} />
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          {statCount ?? jobs.length}
        </span>
      </div>

      {capped && (
        <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
          Showing first 100 of {statCount ?? "100+"}
        </p>
      )}

      {query.isError ? (
        <div role="alert" className="space-y-2 rounded-md border border-red-300 p-2 text-xs dark:border-red-800">
          <p>Could not load this column.</p>
          <button type="button" className={buttonClass} onClick={() => void query.refetch()}>
            Retry
          </button>
        </div>
      ) : query.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
          ))}
          <span className="sr-only">Loading {status} jobs…</span>
        </div>
      ) : jobs.length === 0 ? (
        <p className="rounded-md border border-dashed border-neutral-300 p-4 text-center text-xs text-neutral-500 dark:border-neutral-700">
          No jobs in this column.
        </p>
      ) : (
        <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {jobs.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              disabled={disabled}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onMove={onMove}
            />
          ))}
        </div>
      )}
    </section>
  );
}
