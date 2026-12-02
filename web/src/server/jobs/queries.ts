/**
 * Read-only jobs queries. getDb() is called inside each function so that
 * `next build` never opens a database connection.
 */
import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";

import { getDb } from "../db/client";
import { jobs, processedEmails } from "../db/schema";
import {
  jobListInputSchema,
  type JobFilters,
  type JobStatus,
  type JobSummary,
} from "../trpc/contracts";
import { csvFilename, jobsToCsv } from "./csv";
import {
  cursorExpression,
  cursorFromRow,
  decodeCursor,
  keysetPredicate,
  orderByFor,
} from "./cursor";
import { buildJobsWhere } from "./filters";

type JobListInput = z.infer<typeof jobListInputSchema>;
interface JobListOutput {
  items: JobSummary[];
  nextCursor: string | null;
}

const MAX_EXPORT_ROWS = 5_000;

export async function listJobs(input: JobListInput): Promise<JobListOutput> {
  const db = getDb();
  const cursor = input.cursor ? decodeCursor(input.cursor, input.sort, input.dir) : undefined;
  const predicate = cursor ? keysetPredicate(input.sort, input.dir, cursor) : undefined;

  const rows = await db
    .select({
      id: jobs.id,
      title: jobs.title,
      company: jobs.company,
      location: jobs.location,
      link: jobs.link,
      source: jobs.source,
      status: jobs.status,
      postedDate: jobs.postedDate,
      appliedAt: jobs.appliedAt,
      createdAt: jobs.createdAt,
      emailId: jobs.emailId,
      receivedAt: processedEmails.receivedAt,
      updatedAt: jobs.updatedAt,
      cursorValue: cursorExpression(input.sort),
    })
    .from(jobs)
    .leftJoin(processedEmails, eq(jobs.emailId, processedEmails.emailId))
    .where(and(buildJobsWhere(input), predicate))
    .orderBy(...orderByFor(input.sort, input.dir))
    .limit(input.limit + 1);

  const hasMore = rows.length > input.limit;
  const page = hasMore ? rows.slice(0, input.limit) : rows;
  const items: JobSummary[] = page.map((row) => ({
    id: row.id,
    title: row.title,
    company: row.company,
    location: row.location,
    link: row.link,
    source: row.source,
    status: row.status,
    postedDate: row.postedDate,
    appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    emailId: row.emailId,
    emailReceivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  }));

  const last = page.at(-1);
  const nextCursor =
    hasMore && last ? cursorFromRow(last, input.sort, input.dir) : null;

  return { items, nextCursor };
}

export async function getJobStats(): Promise<{
  total: number;
  byStatus: Record<JobStatus, number>;
}> {
  const db = getDb();
  const rows = await db
    .select({ status: jobs.status, count: sql<number>`count(*)::int` })
    .from(jobs)
    .groupBy(jobs.status);

  const byStatus: Record<JobStatus, number> = {
    new: 0,
    saved: 0,
    applied: 0,
    screening: 0,
    interview: 0,
    offer: 0,
    rejected: 0,
  };
  let total = 0;
  for (const row of rows) {
    byStatus[row.status] = Number(row.count);
    total += Number(row.count);
  }
  return { total, byStatus };
}

export async function exportJobsCsv(filters: JobFilters): Promise<{
  filename: string;
  csv: string;
}> {
  const db = getDb();
  const rows = await db
    .select({
      title: jobs.title,
      company: jobs.company,
      location: jobs.location,
      link: jobs.link,
      source: jobs.source,
      status: jobs.status,
      postedDate: jobs.postedDate,
      appliedAt: jobs.appliedAt,
      createdAt: jobs.createdAt,
    })
    .from(jobs)
    .where(buildJobsWhere(filters))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(MAX_EXPORT_ROWS + 1);

  if (rows.length > MAX_EXPORT_ROWS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Export is limited to 5,000 rows. Narrow the filters and try again.",
    });
  }

  return {
    filename: csvFilename(new Date()),
    csv: jobsToCsv(
      rows.map((row) => ({
        title: row.title,
        company: row.company,
        location: row.location,
        link: row.link,
        source: row.source,
        status: row.status,
        postedDate: row.postedDate,
        appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      })),
    ),
  };
}
