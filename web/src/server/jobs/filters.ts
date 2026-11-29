/**
 * Pure filter helpers for jobs.list / jobs.exportCsv.
 *
 * Every user value reaches SQL through a bound parameter. The only SQL
 * fragments are static; the caller's sort/dir never reach this module.
 */
import { and, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

import { jobs } from "../db/schema";
import type { JobFilters } from "../trpc/contracts";

/** Parse a strict YYYY-MM-DD calendar date as UTC midnight, or null. */
export function parseDateOnly(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function dedupe<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** Build the shared AND-of-filters WHERE clause. */
export function buildJobsWhere(filters: JobFilters): SQL | undefined {
  const conditions: Array<SQL | undefined> = [];

  const q = filters.q?.trim();
  if (q) {
    conditions.push(
      or(
        sql`strpos(lower(${jobs.title}), lower(${q})) > 0`,
        sql`strpos(lower(${jobs.company}), lower(${q})) > 0`,
        sql`strpos(lower(${jobs.location}), lower(${q})) > 0`,
      ),
    );
  }

  const statuses = dedupe(filters.status ?? []);
  if (statuses.length > 0) {
    conditions.push(inArray(jobs.status, statuses));
  }

  const sources = dedupe((filters.source ?? []).filter((value) => value.trim().length > 0));
  if (sources.length > 0) {
    conditions.push(inArray(jobs.source, sources));
  }

  const companies = dedupe(
    (filters.company ?? [])
      .map((value) => value.trim().toLowerCase())
      .filter((value) => value.length > 0),
  );
  if (companies.length > 0) {
    conditions.push(inArray(sql`lower(${jobs.company})`, companies));
  }

  let from: Date | undefined;
  let to: Date | undefined;
  if (filters.from !== undefined) {
    const parsed = parseDateOnly(filters.from);
    if (!parsed) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid date filter." });
    }
    from = parsed;
  }
  if (filters.to !== undefined) {
    const parsed = parseDateOnly(filters.to);
    if (!parsed) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid date filter." });
    }
    to = parsed;
  }
  if (from && to && from > to) {
    // An inverted range is an empty result, not an error.
    return sql`false`;
  }
  if (from) {
    conditions.push(gte(jobs.createdAt, from));
  }
  if (to) {
    conditions.push(lt(jobs.createdAt, addUtcDays(to, 1)));
  }

  return and(...conditions);
}
