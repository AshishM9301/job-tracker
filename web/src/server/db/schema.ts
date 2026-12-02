/**
 * Drizzle schema — the single source of truth for the database.
 *
 * The worker never runs migrations and must not be given DDL rights beyond
 * INSERT/UPDATE/SELECT on these tables. See SPEC.md §5 for the SQL equivalent.
 */
import { sql } from "drizzle-orm";
import {
  bigserial,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const jobStatusEnum = pgEnum("job_status", [
  "new",
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
]);

export const processedEmailStatusEnum = pgEnum("processed_email_status", [
  "ok",
  "skipped",
  "failed",
]);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    link: text("link"),
    applyEmail: text("apply_email"),
    source: text("source").notNull().default("other"),
    postedDate: date("posted_date"),
    emailId: text("email_id"),
    status: jobStatusEnum("status").notNull().default("new"),
    notes: text("notes"),
    /** Deterministic dedupe key; see SPEC.md §5.1. */
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    draftId: text("draft_id"),
  },
  (table) => [
    uniqueIndex("jobs_link_unique").on(table.link),
    uniqueIndex("jobs_dedupe_key_unique").on(table.dedupeKey),
    index("jobs_status_idx").on(table.status),
    index("jobs_company_idx").on(sql`lower(${table.company})`),
    index("jobs_created_at_idx").on(table.createdAt.desc()),
    index("jobs_posted_date_idx").on(table.postedDate.desc()),
  ],
);

export const statusHistory = pgTable(
  "status_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    status: jobStatusEnum("status").notNull(),
    note: text("note"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("status_history_job_idx").on(table.jobId, table.changedAt)],
);

export const processedEmails = pgTable(
  "processed_emails",
  {
    emailId: text("email_id").primaryKey(),
    status: processedEmailStatusEnum("status").notNull(),
    /** Failed attempts so far; rows with attempts >= 3 are permanent. */
    attempts: integer("attempts").notNull().default(0),
    /** Truncated error class/message. Never email content. */
    error: text("error"),
    /** When Gmail received the email (worker internalDate, fallback Date header). */
    receivedAt: timestamp("received_at", { withTimezone: true }),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("processed_emails_processed_at_idx").on(table.processedAt.desc())],
);

export type JobRow = typeof jobs.$inferSelect;
export type NewJobRow = typeof jobs.$inferInsert;
export type StatusHistoryRow = typeof statusHistory.$inferSelect;
export type ProcessedEmailRow = typeof processedEmails.$inferSelect;
