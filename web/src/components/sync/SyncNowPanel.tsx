"use client";

import { useState } from "react";

import { trpc } from "@/lib/trpc";
import type { SyncStatus } from "@/server/trpc/contracts";

const UNAVAILABLE = "Queue unavailable — the scheduled sync still runs";
const COUNT_FIELDS = [
  "fetched",
  "retried",
  "skippedByFilter",
  "skippedByLlm",
  "llmFailed",
  "jobsInserted",
  "jobsUpdated",
] as const;

function formatTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function StatusDetails({ status }: { status: SyncStatus }) {
  return (
    <dl className="mt-3 grid gap-2 text-xs text-neutral-600 dark:text-neutral-400 sm:grid-cols-2">
      <div>
        <dt className="font-medium text-neutral-800 dark:text-neutral-200">Last run state</dt>
        <dd>{status.state}</dd>
      </div>
      <div>
        <dt className="font-medium text-neutral-800 dark:text-neutral-200">Run id</dt>
        <dd className="break-all">{status.runId ?? "—"}</dd>
      </div>
      <div>
        <dt className="font-medium text-neutral-800 dark:text-neutral-200">Started</dt>
        <dd>{formatTime(status.startedAt)}</dd>
      </div>
      <div>
        <dt className="font-medium text-neutral-800 dark:text-neutral-200">Finished</dt>
        <dd>{formatTime(status.finishedAt)}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="font-medium text-neutral-800 dark:text-neutral-200">Counts</dt>
        <dd>
          {COUNT_FIELDS.map((field) => `${field}: ${status[field]}`).join(" · ")}
        </dd>
      </div>
      {status.lastErrorClass ? (
        <div className="sm:col-span-2">
          <dt className="font-medium text-neutral-800 dark:text-neutral-200">Error class</dt>
          <dd>{status.lastErrorClass}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/** Manual sync trigger plus read-only run status. No email content is fetched. */
export function SyncNowPanel() {
  const utils = trpc.useUtils();
  const [message, setMessage] = useState<string | null>(null);
  const statusQuery = trpc.sync.status.useQuery(undefined, { refetchInterval: 10_000 });
  const request = trpc.sync.request.useMutation({
    onSettled: () => {
      void utils.sync.status.invalidate();
    },
  });

  const data = statusQuery.data;
  const status = data?.status ?? null;
  const available = data?.available ?? false;
  const busy =
    request.isPending || status?.state === "queued" || status?.state === "running";

  async function syncNow() {
    try {
      const result = await request.mutateAsync();
      if (result.reason === "queued") setMessage("Sync requested");
      else if (result.reason === "already_queued") setMessage("A sync is already queued");
      else setMessage(UNAVAILABLE);
    } catch {
      // The API never returns connection details; keep the UI message generic.
      setMessage(UNAVAILABLE);
    }
  }

  return (
    <div className="rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="rounded-md border border-neutral-400 px-3 py-1.5 text-sm hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-neutral-800"
          disabled={busy}
          onClick={() => void syncNow()}
        >
          {request.isPending ? "Requesting…" : "Sync now"}
        </button>
        <span className="text-xs text-neutral-500">
          {available ? "Queue reachable" : UNAVAILABLE}
        </span>
      </div>
      {message ? (
        <p role="status" aria-live="polite" className="mt-2 text-sm">
          {message}
        </p>
      ) : null}
      {status ? (
        <StatusDetails status={status} />
      ) : (
        <p className="mt-3 text-xs text-neutral-500">No sync run recorded yet.</p>
      )}
    </div>
  );
}
