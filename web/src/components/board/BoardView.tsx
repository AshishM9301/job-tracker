"use client";

import type { z } from "zod";
import { useCallback, useState } from "react";

import { insertJobSorted, boardListInput, moveStats, removeJob } from "@/lib/board";
import { JOB_STATUS_ORDER } from "@/lib/job-status";
import { trpc } from "@/lib/trpc";
import { trpcErrorCode } from "@/lib/trpc-error";
import type {
  jobListOutputSchema,
  jobStatsOutputSchema,
  JobStatus,
} from "@/server/trpc/contracts";

import { BoardColumn } from "./BoardColumn";

type ListData = z.infer<typeof jobListOutputSchema>;
type StatsData = z.infer<typeof jobStatsOutputSchema>;

interface ListSnapshot {
  status: JobStatus;
  data: ListData | undefined;
}
interface MoveContext {
  lists: ListSnapshot[];
  stats: StatsData | undefined;
}

/** Kanban: seven columns with optimistic moves and snapshot rollback. */
export function BoardView() {
  const utils = trpc.useUtils();
  const statsQuery = trpc.jobs.stats.useQuery();
  const [dragSource, setDragSource] = useState<JobStatus | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const move = trpc.jobs.updateStatus.useMutation({
    onMutate: async ({ id, status }) => {
      await Promise.all([
        ...JOB_STATUS_ORDER.map((column) => utils.jobs.list.cancel(boardListInput(column))),
        utils.jobs.stats.cancel(),
      ]);
      const lists: ListSnapshot[] = JOB_STATUS_ORDER.map((column) => ({
        status: column,
        data: utils.jobs.list.getData(boardListInput(column)),
      }));
      const stats = utils.jobs.stats.getData();
      const source = lists.find((entry) => entry.data?.items.some((item) => item.id === id));
      const from = source?.status;

      if (from && from !== status && source?.data) {
        const moved = source.data.items.find((item) => item.id === id);
        utils.jobs.list.setData(boardListInput(from), {
          ...source.data,
          items: removeJob(source.data.items, id),
        });
        if (moved) {
          const target = lists.find((entry) => entry.status === status)?.data;
          if (target) {
            utils.jobs.list.setData(boardListInput(status), {
              ...target,
              items: insertJobSorted(target.items, { ...moved, status }).slice(0, 100),
            });
          }
        }
        if (stats) {
          utils.jobs.stats.setData(undefined, {
            ...stats,
            byStatus: moveStats(stats.byStatus, from, status),
          });
        }
      }
      return { lists, stats };
    },
    onError: (error, _variables, context) => {
      if (context) {
        for (const entry of context.lists) {
          if (entry.data !== undefined) {
            utils.jobs.list.setData(boardListInput(entry.status), entry.data);
          }
        }
        if (context.stats !== undefined) utils.jobs.stats.setData(undefined, context.stats);
      }
      if (trpcErrorCode(error) === "NOT_FOUND") {
        setGlobalError("This job no longer exists.");
        void utils.jobs.list.invalidate();
        void utils.jobs.stats.invalidate();
      } else {
        setGlobalError("Could not move the job. Please try again.");
      }
    },
    onSettled: () => {
      void utils.jobs.list.invalidate();
      void utils.jobs.stats.invalidate();
    },
  });

  const handleMove = useCallback(
    (id: string, to: JobStatus) => {
      setGlobalError(null);
      if (move.isPending) return;
      move.mutate({ id, status: to });
    },
    [move],
  );

  const handleDragStart = useCallback((_id: string, from: JobStatus) => setDragSource(from), []);
  const handleDragEnd = useCallback(() => setDragSource(null), []);

  return (
    <div className="space-y-3">
      {globalError && (
        <p role="alert" className="rounded-md border border-red-300 p-3 text-sm text-red-700 dark:border-red-800 dark:text-red-300">
          {globalError}
        </p>
      )}
      {statsQuery.isError && (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Column totals are unavailable; the boards are still loaded below.
        </p>
      )}
      <div className="flex gap-3 overflow-x-auto pb-3">
        {JOB_STATUS_ORDER.map((status) => (
          <BoardColumn
            key={status}
            status={status}
            statCount={statsQuery.data?.byStatus[status]}
            disabled={move.isPending}
            dragSource={dragSource}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onMove={handleMove}
          />
        ))}
      </div>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Drag a card to change its status, or use the status selector on a card. Each column shows
        at most 100 jobs.
      </p>
    </div>
  );
}
