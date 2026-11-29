"use client";

import { useEffect, useState } from "react";

import { JOB_SOURCES, type JobStatus } from "@/server/trpc/contracts";

const STATUSES: readonly JobStatus[] = [
  "new",
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
];

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400";

interface FilterBarProps {
  q: string;
  statuses: JobStatus[];
  sources: string[];
  companies: string[];
  from?: string;
  to?: string;
  onSearch: (value: string) => void;
  onToggleStatus: (status: JobStatus) => void;
  onToggleSource: (source: string) => void;
  onCompanyApply: (value: string) => void;
  onFromChange: (value: string | undefined) => void;
  onToChange: (value: string | undefined) => void;
  onClearAll: () => void;
}

export function FilterBar({
  q,
  statuses,
  sources,
  companies,
  from,
  to,
  onSearch,
  onToggleStatus,
  onToggleSource,
  onCompanyApply,
  onFromChange,
  onToChange,
  onClearAll,
}: FilterBarProps) {
  const [searchText, setSearchText] = useState(q);
  const companyValue = companies[0] ?? "";
  const [companyText, setCompanyText] = useState(companyValue);

  useEffect(() => {
    setSearchText((current) => (current === q ? current : q));
  }, [q]);

  useEffect(() => {
    if (searchText === q) return;
    const handle = window.setTimeout(() => onSearch(searchText), 300);
    return () => window.clearTimeout(handle);
  }, [searchText, q, onSearch]);

  useEffect(() => {
    setCompanyText((current) => (current === companyValue ? current : companyValue));
  }, [companyValue]);

  const invalidRange = Boolean(from && to && from > to);
  const chipClass = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-xs capitalize ${focusRing} ${
      active
        ? "border-blue-600 bg-blue-600 text-white dark:border-blue-400 dark:bg-blue-500"
        : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
    }`;

  return (
    <section
      aria-label="Job filters"
      className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="job-search" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
            Search title, company or location
          </label>
          <input
            id="job-search"
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="Search…"
            className={`mt-1 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900 ${focusRing}`}
          />
        </div>
        <div>
          <label htmlFor="job-company" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
            Company (exact)
          </label>
          <input
            id="job-company"
            type="text"
            value={companyText}
            onChange={(event) => setCompanyText(event.target.value)}
            onBlur={() => onCompanyApply(companyText.trim())}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onCompanyApply(companyText.trim());
              }
            }}
            placeholder="Company name"
            className={`mt-1 w-56 rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900 ${focusRing}`}
          />
        </div>
        <div>
          <label htmlFor="job-from" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
            Added from
          </label>
          <input
            id="job-from"
            type="date"
            value={from ?? ""}
            onChange={(event) => onFromChange(event.target.value || undefined)}
            className={`mt-1 rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900 ${focusRing}`}
          />
        </div>
        <div>
          <label htmlFor="job-to" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
            Added to
          </label>
          <input
            id="job-to"
            type="date"
            value={to ?? ""}
            onChange={(event) => onToChange(event.target.value || undefined)}
            className={`mt-1 rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900 ${focusRing}`}
          />
        </div>
        <button
          type="button"
          onClick={onClearAll}
          className={`rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800 ${focusRing}`}
        >
          Clear all
        </button>
      </div>
      {invalidRange && (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
          “Added from” is after “Added to”; no jobs will match.
        </p>
      )}
      <fieldset>
        <legend className="mb-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
          Status
        </legend>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={statuses.includes(status)}
              onClick={() => onToggleStatus(status)}
              className={chipClass(statuses.includes(status))}
            >
              {status}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
          Source
        </legend>
        <div className="flex flex-wrap gap-2">
          {JOB_SOURCES.map((source) => (
            <button
              key={source}
              type="button"
              aria-pressed={sources.includes(source)}
              onClick={() => onToggleSource(source)}
              className={chipClass(sources.includes(source))}
            >
              {source}
            </button>
          ))}
        </div>
      </fieldset>
    </section>
  );
}
