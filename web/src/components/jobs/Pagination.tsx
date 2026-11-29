"use client";

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400";
const buttonClass = `rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 ${focusRing}`;

interface PaginationProps {
  limit: number;
  pageCount: number;
  hasNext: boolean;
  hasPrevious: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onLimitChange: (limit: number) => void;
}

export function Pagination({
  limit,
  pageCount,
  hasNext,
  hasPrevious,
  onPrevious,
  onNext,
  onLimitChange,
}: PaginationProps) {
  return (
    <nav aria-label="Job list pages" className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" className={buttonClass} disabled={!hasPrevious} onClick={onPrevious}>
        Previous
      </button>
      <button type="button" className={buttonClass} disabled={!hasNext} onClick={onNext}>
        Next
      </button>
      <span className="text-neutral-600 dark:text-neutral-400">{pageCount} on this page</span>
      <label htmlFor="page-limit" className="ml-auto text-neutral-600 dark:text-neutral-400">
        Rows per page
      </label>
      <select
        id="page-limit"
        value={limit}
        onChange={(event) => onLimitChange(Number(event.target.value))}
        className={`rounded-md border border-neutral-300 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900 ${focusRing}`}
      >
        <option value={25}>25</option>
        <option value={50}>50</option>
        <option value={100}>100</option>
      </select>
    </nav>
  );
}
