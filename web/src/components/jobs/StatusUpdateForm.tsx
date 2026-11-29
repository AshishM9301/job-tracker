"use client";

import { useEffect, useState } from "react";

import { JOB_STATUS_ORDER } from "@/lib/job-status";
import { trpc } from "@/lib/trpc";
import { trpcErrorCode } from "@/lib/trpc-error";
import type { JobDetail, JobStatus } from "@/server/trpc/contracts";

const buttonClass =
  "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400";

export function StatusUpdateForm({ job }: { job: JobDetail }) {
  const utils = trpc.useUtils();
  const [status, setStatus] = useState<JobStatus>(job.status);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setStatus(job.status), [job.status]);

  const mutation = trpc.jobs.updateStatus.useMutation({
    onSuccess: async (result) => {
      setNote("");
      setMessage(result.history === null ? "Status unchanged." : "Status updated.");
      setError(null);
      await Promise.all([
        utils.jobs.byId.invalidate({ id: job.id }),
        utils.jobs.list.invalidate(),
        utils.jobs.stats.invalidate(),
      ]);
    },
    onError: (caught) => {
      setError(
        trpcErrorCode(caught) === "NOT_FOUND"
          ? "This job no longer exists."
          : "Could not update the status. Please try again.",
      );
      setMessage(null);
    },
  });

  return (
    <form
      className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
      onSubmit={(event) => {
        event.preventDefault();
        if (status === job.status || mutation.isPending) return;
        setMessage(null);
        setError(null);
        mutation.mutate({ id: job.id, status, note: note.trim() ? note : undefined });
      }}
    >
      <h2 className="text-sm font-semibold">Update status</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block text-xs text-neutral-600 dark:text-neutral-400">Status</span>
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as JobStatus)}
            className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-sm capitalize text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100 dark:focus-visible:outline-blue-400"
          >
            {JOB_STATUS_ORDER.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="block flex-1">
          <span className="mb-1 block text-xs text-neutral-600 dark:text-neutral-400">
            Note (optional)
          </span>
          <input
            type="text"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
            className="w-full rounded border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100 dark:focus-visible:outline-blue-400"
          />
        </label>
        <button type="submit" className={buttonClass} disabled={status === job.status || mutation.isPending}>
          {mutation.isPending ? "Updating…" : "Update status"}
        </button>
      </div>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Recorded only when the status changes
      </p>
      <p aria-live="polite" className="text-sm text-green-700 dark:text-green-300">
        {message}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}
