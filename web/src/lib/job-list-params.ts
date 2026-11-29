/**
 * Pure URL state for the jobs table. No React or Next imports: callers pass
 * URLSearchParams (ReadonlyURLSearchParams is structurally compatible).
 */
import type { JobStatus } from "@/server/trpc/contracts";

const STATUSES: readonly JobStatus[] = [
  "new",
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
];
const SORTS = ["created_at", "posted_date", "company", "title", "status"] as const;
const DIRECTIONS = ["asc", "desc"] as const;

export type JobListSort = (typeof SORTS)[number];
export type JobListDir = (typeof DIRECTIONS)[number];

export interface JobListParams {
  q?: string;
  status?: JobStatus[];
  source?: string[];
  company?: string[];
  from?: string;
  to?: string;
  sort: JobListSort;
  dir: JobListDir;
  limit: number;
  cursor?: string;
}

function isStatus(value: string): value is JobStatus {
  return STATUSES.includes(value as JobStatus);
}

function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** Parse a shared/stale URL into a valid list input; bad values are dropped. */
export function parseJobListSearchParams(searchParams: URLSearchParams): JobListParams {
  const result: JobListParams = { sort: "created_at", dir: "desc", limit: 50 };

  const q = searchParams.get("q")?.trim();
  if (q && q.length <= 200) result.q = q;

  const statuses = unique(searchParams.getAll("status").filter(isStatus));
  if (statuses.length > 0) result.status = statuses.slice(0, 7);

  const sources = unique(
    searchParams
      .getAll("source")
      .filter((value) => value.length > 0 && value.length <= 50),
  );
  if (sources.length > 0) result.source = sources.slice(0, 20);

  const companies = unique(
    searchParams
      .getAll("company")
      .map((value) => value.trim())
      .filter((value) => value.length > 0 && value.length <= 200),
  );
  if (companies.length > 0) result.company = companies.slice(0, 50);

  const from = searchParams.get("from");
  if (from && isDateOnly(from)) result.from = from;
  const to = searchParams.get("to");
  if (to && isDateOnly(to)) result.to = to;

  const sort = searchParams.get("sort");
  if (sort && (SORTS as readonly string[]).includes(sort)) result.sort = sort as JobListSort;

  const dir = searchParams.get("dir");
  if (dir && (DIRECTIONS as readonly string[]).includes(dir)) result.dir = dir as JobListDir;

  const rawLimit = searchParams.get("limit");
  if (rawLimit !== null) {
    const limit = Number(rawLimit);
    if (Number.isInteger(limit) && limit >= 1 && limit <= 100) result.limit = limit;
  }

  const cursor = searchParams.get("cursor");
  if (cursor && cursor.length <= 500) result.cursor = cursor;

  return result;
}

/** Serialize with a stable key order; omit empty values and defaults. */
export function serializeJobListSearchParams(input: Partial<JobListParams>): string {
  const params = new URLSearchParams();

  const q = input.q?.trim();
  if (q) params.set("q", q);
  for (const status of input.status ?? []) params.append("status", status);
  for (const source of input.source ?? []) params.append("source", source);
  for (const company of input.company ?? []) {
    const value = company.trim();
    if (value) params.append("company", value);
  }
  if (input.from) params.set("from", input.from);
  if (input.to) params.set("to", input.to);

  const sort = input.sort ?? "created_at";
  if (sort !== "created_at") params.set("sort", sort);
  const dir = input.dir ?? "desc";
  if (dir !== "desc") params.set("dir", dir);
  const limit = input.limit ?? 50;
  if (limit !== 50) params.set("limit", String(limit));
  if (input.cursor) params.set("cursor", input.cursor);

  return params.toString();
}
