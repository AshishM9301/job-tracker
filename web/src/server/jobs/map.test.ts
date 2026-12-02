import { describe, expect, it } from "vitest";

import type { JobRow, StatusHistoryRow } from "../db/schema";
import { toJobDetail, toJobSummary, toStatusHistoryEntry } from "./map";

const row: JobRow = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Backend Engineer",
  company: "Acme",
  location: null,
  link: null,
  applyEmail: "apply@acme.example",
  source: "linkedin",
  postedDate: null,
  emailId: "email-a",
  status: "new",
  notes: "a note",
  dedupeKey: "task6-a",
  createdAt: new Date("2026-11-20T10:00:00Z"),
  updatedAt: new Date("2026-11-21T10:00:00Z"),
  appliedAt: new Date("2026-11-22T10:00:00Z"),
  draftId: null,
};

const history: StatusHistoryRow[] = [
  {
    id: 1,
    jobId: row.id,
    status: "new",
    note: null,
    changedAt: new Date("2026-11-20T10:00:00Z"),
  },
  {
    id: 2,
    jobId: row.id,
    status: "applied",
    note: "Applied via smoke",
    changedAt: new Date("2026-11-22T10:00:00Z"),
  },
];

describe("toJobSummary", () => {
  it("maps nulls and ISO dates correctly", () => {
    expect(toJobSummary(row)).toEqual({
      id: row.id,
      title: "Backend Engineer",
      company: "Acme",
      location: null,
      link: null,
      source: "linkedin",
      status: "new",
      postedDate: null,
      appliedAt: "2026-11-22T10:00:00.000Z",
      createdAt: "2026-11-20T10:00:00.000Z",
      emailId: "email-a",
      emailReceivedAt: null,
      updatedAt: "2026-11-21T10:00:00.000Z",
    });
  });
});

describe("toStatusHistoryEntry", () => {
  it("maps ids, statuses, notes and dates", () => {
    expect(history.map(toStatusHistoryEntry)).toEqual([
      { id: 1, status: "new", note: null, changedAt: "2026-11-20T10:00:00.000Z" },
      {
        id: 2,
        status: "applied",
        note: "Applied via smoke",
        changedAt: "2026-11-22T10:00:00.000Z",
      },
    ]);
  });
});

describe("toJobDetail", () => {
  it("adds notes, apply email, email id, draft id, updatedAt and history", () => {
    const detail = toJobDetail(row, history.map(toStatusHistoryEntry));
    expect(detail).toMatchObject({
      notes: "a note",
      applyEmail: "apply@acme.example",
      emailId: "email-a",
      draftId: null,
      updatedAt: "2026-11-21T10:00:00.000Z",
    });
    expect(detail.history.map((entry) => entry.status)).toEqual(["new", "applied"]);
    expect(detail.history[1]?.note).toBe("Applied via smoke");
  });

  it("maps the source email's received date into the detail", () => {
    const received = new Date("2026-11-19T08:30:00Z");
    const detail = toJobDetail(row, history.map(toStatusHistoryEntry), received);
    expect(detail.emailReceivedAt).toBe("2026-11-19T08:30:00.000Z");
    expect(detail.emailId).toBe("email-a");
  });
});
