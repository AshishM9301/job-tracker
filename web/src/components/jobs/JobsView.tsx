"use client";

import { keepPreviousData } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { FilterBar } from "./FilterBar";
import { JobsTable, type SortableColumn } from "./JobsTable";
import { Pagination } from "./Pagination";
import {
  parseJobListSearchParams,
  serializeJobListSearchParams,
  type JobListParams,
} from "@/lib/job-list-params";
import { derivePaginationState } from "@/lib/pagination";
import { trpc } from "@/lib/trpc";
import type { JobStatus } from "@/server/trpc/contracts";

const buttonClass =
  "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400";

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("data" in error)) return undefined;
  const data = (error as { data?: { code?: unknown } }).data;
  return data && typeof data.code === "string" ? data.code : undefined;
}

/** Skeleton rows for the initial load. */
function TableSkeleton() {
  return (
    <div aria-busy="true" className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="h-8 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
      ))}
      <span className="sr-only">Loading jobs…</span>
    </div>
  );
}

export function JobsView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const input = useMemo(() => parseJobListSearchParams(new URLSearchParams(search)), [search]);
  // undefined represents the first page in the previous-page stack.
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([]);

  const navigate = useCallback(
    (next: Partial<JobListParams>, resetCursor: boolean) => {
      const merged: JobListParams = { ...input, ...next };
      if (resetCursor) {
        delete merged.cursor;
        setCursorStack([]);
      }
      const query = serializeJobListSearchParams(merged);
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [input, pathname, router],
  );

  const listQuery = trpc.jobs.list.useQuery(input, { placeholderData: keepPreviousData });
  const pagination = derivePaginationState({
    nextCursor: listQuery.data?.nextCursor,
    isPlaceholderData: listQuery.isPlaceholderData,
    isFetching: listQuery.isFetching,
    previousCount: cursorStack.length,
  });
  const statsQuery = trpc.jobs.stats.useQuery();
  const exportMutation = trpc.jobs.exportCsv.useMutation();

  const items = listQuery.data?.items ?? [];
  const nextCursor = pagination.nextCursor;

  const handleSearch = useCallback(
    (value: string) => {
      const q = value.trim() || undefined;
      if (q === input.q) return;
      navigate({ q }, true);
    },
    [input.q, navigate],
  );

  const handleToggleStatus = useCallback(
    (status: JobStatus) => {
      const current = input.status ?? [];
      const next = current.includes(status)
        ? current.filter((value) => value !== status)
        : [...current, status];
      navigate({ status: next.length > 0 ? next : undefined }, true);
    },
    [input.status, navigate],
  );

  const handleToggleSource = useCallback(
    (source: string) => {
      const current = input.source ?? [];
      const next = current.includes(source)
        ? current.filter((value) => value !== source)
        : [...current, source];
      navigate({ source: next.length > 0 ? next : undefined }, true);
    },
    [input.source, navigate],
  );

  const handleCompanyApply = useCallback(
    (value: string) => {
      const next = value || undefined;
      const current = input.company?.[0] ?? undefined;
      if (next === current) return;
      navigate({ company: next ? [next] : undefined }, true);
    },
    [input.company, navigate],
  );

  const handleFromChange = useCallback(
    (value: string | undefined) => navigate({ from: value }, true),
    [navigate],
  );
  const handleToChange = useCallback(
    (value: string | undefined) => navigate({ to: value }, true),
    [navigate],
  );

  const handleClearAll = useCallback(() => {
    setCursorStack([]);
    router.replace(pathname, { scroll: false });
  }, [pathname, router]);

  const handleSort = useCallback(
    (column: SortableColumn) => {
      if (input.sort === column) {
        navigate({ dir: input.dir === "asc" ? "desc" : "asc" }, true);
      } else {
        navigate({ sort: column, dir: column === "created_at" ? "desc" : "asc" }, true);
      }
    },
    [input.sort, input.dir, navigate],
  );

  const handleNext = useCallback(() => {
    if (!pagination.hasNext || !nextCursor) return;
    if (listQuery.isFetching || listQuery.isPlaceholderData) return;
    setCursorStack((stack) => [...stack, input.cursor]);
    navigate({ cursor: nextCursor }, false);
  }, [pagination.hasNext, nextCursor, listQuery.isFetching, listQuery.isPlaceholderData, input.cursor, navigate]);

  const handlePrevious = useCallback(() => {
    if (!pagination.hasPrevious) return;
    if (listQuery.isFetching || listQuery.isPlaceholderData) return;
    const previous = cursorStack.at(-1);
    setCursorStack((stack) => stack.slice(0, -1));
    navigate({ cursor: previous }, false);
  }, [pagination.hasPrevious, listQuery.isFetching, listQuery.isPlaceholderData, cursorStack, navigate]);

  const handleLimitChange = useCallback(
    (limit: number) => navigate({ limit }, true),
    [navigate],
  );

  const handleExport = useCallback(() => {
    exportMutation.mutate({
      q: input.q,
      status: input.status,
      source: input.source,
      company: input.company,
      from: input.from,
      to: input.to,
    }, {
      onSuccess: ({ filename, csv }) => {
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      },
    });
  }, [exportMutation, input]);

  const initialLoading = listQuery.isPending && !listQuery.data;
  const listError = listQuery.error;
  const empty = !initialLoading && !listError && items.length === 0;
  const noJobsAtAll = statsQuery.data?.total === 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-neutral-600 dark:text-neutral-400">
          {statsQuery.data ? `${statsQuery.data.total} jobs total` : "Jobs"}
        </span>
        <button
          type="button"
          className={buttonClass}
          onClick={handleExport}
          disabled={exportMutation.isPending}
        >
          {exportMutation.isPending ? "Exporting…" : "Export CSV"}
        </button>
      </div>

      {exportMutation.isError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {errorCode(exportMutation.error) === "BAD_REQUEST"
            ? "Export is limited to 5,000 rows. Narrow the filters and try again."
            : "Export failed. Please try again."}
        </p>
      )}

      <FilterBar
        q={input.q ?? ""}
        statuses={input.status ?? []}
        sources={input.source ?? []}
        companies={input.company ?? []}
        from={input.from}
        to={input.to}
        onSearch={handleSearch}
        onToggleStatus={handleToggleStatus}
        onToggleSource={handleToggleSource}
        onCompanyApply={handleCompanyApply}
        onFromChange={handleFromChange}
        onToChange={handleToChange}
        onClearAll={handleClearAll}
      />

      {listError ? (
        <div role="alert" className="space-y-2 rounded-lg border border-red-300 p-4 text-sm dark:border-red-800">
          <p>Could not load jobs. Please try again.</p>
          <div className="flex gap-2">
            <button type="button" className={buttonClass} onClick={() => void listQuery.refetch()}>
              Retry
            </button>
            {input.cursor && errorCode(listError) === "BAD_REQUEST" && (
              <button type="button" className={buttonClass} onClick={handleClearAll}>
                Back to first page
              </button>
            )}
          </div>
        </div>
      ) : initialLoading ? (
        <TableSkeleton />
      ) : empty ? (
        <div className="rounded-lg border border-dashed border-neutral-300 p-10 text-center text-sm text-neutral-500 dark:border-neutral-700">
          <p>{noJobsAtAll ? "No jobs yet." : "No jobs match these filters."}</p>
          {!noJobsAtAll && (
            <button type="button" className={`${buttonClass} mt-3`} onClick={handleClearAll}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {listQuery.isFetching && (
            <p aria-live="polite" className="text-xs text-neutral-500 dark:text-neutral-400">
              Updating…
            </p>
          )}
          <JobsTable jobs={items} sort={input.sort} dir={input.dir} onSort={handleSort} />
          <Pagination
            limit={input.limit}
            pageCount={items.length}
            hasNext={pagination.hasNext}
            hasPrevious={pagination.hasPrevious}
            onPrevious={handlePrevious}
            onNext={handleNext}
            onLimitChange={handleLimitChange}
          />
        </div>
      )}
    </div>
  );
}
