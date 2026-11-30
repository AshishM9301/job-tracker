/**
 * Opaque keyset cursor. Pure: no database access at module scope.
 * Cursor payloads are validated with zod before they can reach SQL.
 */
import { TRPCError } from "@trpc/server";
import { and, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { jobs } from "../db/schema";
import { jobStatusSchema } from "../trpc/contracts";

import { parseDateOnly } from "./filters";

export const JOB_SORT_KEYS = [
  "created_at",
  "posted_date",
  "company",
  "title",
  "status",
] as const;
export type JobSortKey = (typeof JOB_SORT_KEYS)[number];

export const JOB_SORT_DIRECTIONS = ["asc", "desc"] as const;
export type JobSortDir = (typeof JOB_SORT_DIRECTIONS)[number];

const MAX_CURSOR_LENGTH = 500;

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/;

/** Regex shape plus a real UTC calendar check; rejects e.g. 2026-02-31. */
function isValidTimestamp(value: string): boolean {
  const match = TIMESTAMP_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  if (year < 1) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

const timestampValue = z.string().refine(isValidTimestamp, "Invalid timestamp");
const dateValue = z
  .string()
  .refine((value) => parseDateOnly(value) !== null, "Invalid date")
  .nullable()
  .refine(
    (value) => value === null || Number(value.slice(0, 4)) >= 1,
    "Invalid date",
  );
const lowerCaseValue = z.string().refine((value) => value === value.toLowerCase(), "Cursor value must be lowercase");
const baseFields = { v: z.literal(1), dir: z.enum(JOB_SORT_DIRECTIONS), id: z.string().uuid() };

const cursorPayloadSchema = z.discriminatedUnion("sort", [
  z.object({ ...baseFields, sort: z.literal("created_at"), value: timestampValue }),
  z.object({ ...baseFields, sort: z.literal("posted_date"), value: dateValue }),
  z.object({ ...baseFields, sort: z.literal("company"), value: lowerCaseValue }),
  z.object({ ...baseFields, sort: z.literal("title"), value: lowerCaseValue }),
  z.object({ ...baseFields, sort: z.literal("status"), value: jobStatusSchema }),
]);

export type CursorPayload = z.infer<typeof cursorPayloadSchema>;

function badCursor(): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid cursor." });
}

/** The exact sort value selected alongside each row. */
export function cursorExpression(sort: JobSortKey): SQL<string | null> {
  switch (sort) {
    case "created_at":
      // Postgres microseconds are preserved; a JS Date would truncate them.
      return sql<string>`to_char(${jobs.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
    case "posted_date":
      return sql<string | null>`to_char(${jobs.postedDate}, 'YYYY-MM-DD')`;
    case "company":
      return sql<string>`lower(${jobs.company})`;
    case "title":
      return sql<string>`lower(${jobs.title})`;
    case "status":
      return sql<string>`${jobs.status}::text`;
  }
}

function sortColumn(sort: JobSortKey): SQL {
  switch (sort) {
    case "created_at":
      return sql`${jobs.createdAt}`;
    case "posted_date":
      return sql`${jobs.postedDate}`;
    case "company":
      return sql`lower(${jobs.company})`;
    case "title":
      return sql`lower(${jobs.title})`;
    case "status":
      return sql`${jobs.status}`;
  }
}

function valueExpression(sort: JobSortKey, value: string): SQL {
  switch (sort) {
    case "created_at":
      return sql`${value}::timestamptz`;
    case "posted_date":
      return sql`${value}::date`;
    case "status":
      return sql`${value}::job_status`;
    case "company":
    case "title":
      return sql`${value}`;
  }
}

/** Fixed order-by map: expressions come from this code, never from input. */
export function orderByFor(sort: JobSortKey, dir: JobSortDir): SQL[] {
  const direction = dir === "asc" ? sql`asc` : sql`desc`;
  const column = sortColumn(sort);
  const nullsLast = sort === "posted_date" ? sql` NULLS LAST` : sql``;
  return [sql`${column} ${direction}${nullsLast}`, sql`${jobs.id} ${direction}`];
}

/** Build the strict-after predicate for a page boundary. */
export function keysetPredicate(
  sort: JobSortKey,
  dir: JobSortDir,
  cursor: CursorPayload,
): SQL | undefined {
  const idCompare =
    dir === "asc" ? sql`${jobs.id} > ${cursor.id}::uuid` : sql`${jobs.id} < ${cursor.id}::uuid`;

  if (sort === "posted_date") {
    if (cursor.value === null) {
      // Only the NULL tail remains; NULLS LAST is stable in both directions.
      return and(isNull(jobs.postedDate), idCompare);
    }
    const value = valueExpression(sort, cursor.value);
    const after =
      dir === "asc" ? sql`${sortColumn(sort)} > ${value}` : sql`${sortColumn(sort)} < ${value}`;
    const same =
      dir === "asc" ? sql`${sortColumn(sort)} = ${value}` : sql`${sortColumn(sort)} = ${value}`;
    return or(after, and(same, idCompare), isNull(jobs.postedDate));
  }

  if (cursor.value === null) badCursor();
  const value = valueExpression(sort, cursor.value);
  const after =
    dir === "asc" ? sql`${sortColumn(sort)} > ${value}` : sql`${sortColumn(sort)} < ${value}`;
  const same = sql`${sortColumn(sort)} = ${value}`;
  return or(after, and(same, idCompare));
}

/** Encode a validated payload as opaque base64url JSON. */
export function encodeCursor(payload: CursorPayload): string {
  const parsed = cursorPayloadSchema.safeParse(payload);
  if (!parsed.success) badCursor();
  return Buffer.from(JSON.stringify(parsed.data), "utf8").toString("base64url");
}

/** Decode and validate a cursor against the sort/dir of the current request. */
export function decodeCursor(raw: string, sort: JobSortKey, dir: JobSortDir): CursorPayload {
  if (raw.length === 0 || raw.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    badCursor();
  }
  const json = Buffer.from(raw, "base64url").toString("utf8");
  if (Buffer.from(json, "utf8").toString("base64url") !== raw) badCursor();
  let decoded: unknown;
  try {
    decoded = JSON.parse(json);
  } catch {
    badCursor();
  }
  const parsed = cursorPayloadSchema.safeParse(decoded);
  if (!parsed.success) badCursor();
  if (parsed.data.sort !== sort || parsed.data.dir !== dir) badCursor();
  return parsed.data;
}

/** Build a cursor from a selected row's exact sort value. */
export function cursorFromRow(
  row: { id: string; cursorValue: string | null },
  sort: JobSortKey,
  dir: JobSortDir,
): string {
  const id = row.id;
  if (sort === "posted_date") {
    return encodeCursor({ v: 1, sort, dir, value: row.cursorValue, id });
  }
  if (row.cursorValue === null) badCursor();
  const value = row.cursorValue;
  switch (sort) {
    case "created_at":
      return encodeCursor({ v: 1, sort, dir, value, id });
    case "company":
      return encodeCursor({ v: 1, sort, dir, value, id });
    case "title":
      return encodeCursor({ v: 1, sort, dir, value, id });
    case "status": {
      const parsed = jobStatusSchema.safeParse(value);
      if (!parsed.success) badCursor();
      return encodeCursor({ v: 1, sort, dir, value: parsed.data, id });
    }
  }
}
