import { describe, expect, it } from "vitest";

import type { JobSummary } from "@/server/trpc/contracts";

import {
  boardListInput,
  compareJobs,
  insertJobSorted,
  moveStats,
  removeJob,
} from "./board";

function job(id: string, createdAt: string): JobSummary {
  return {
    id,
    title: `Job ${id}`,
    company: "Acme",
    location: null,
    link: null,
    source: "other",
    status: "new",
    postedDate: null,
    appliedAt: null,
    createdAt,
  };
}

const OLD = job("00000000-0000-4000-8000-000000000001", "2026-11-20T10:00:00.000Z");
const NEW = job("00000000-0000-4000-8000-000000000002", "2026-11-21T10:00:00.000Z");
const SAME_A = job("00000000-0000-4000-8000-000000000003", "2026-11-21T10:00:00.000Z");
const SAME_B = job("00000000-0000-4000-8000-000000000004", "2026-11-21T10:00:00.000Z");

describe("boardListInput", () => {
  it("is the exact per-column list input", () => {
    expect(boardListInput("applied")).toEqual({
      status: ["applied"],
      sort: "created_at",
      dir: "desc",
      limit: 100,
    });
  });
});

describe("compareJobs", () => {
  it("orders newer createdAt first and breaks ties by id descending", () => {
    expect([OLD, NEW, SAME_A, SAME_B].sort(compareJobs).map((item) => item.id)).toEqual([
      SAME_B.id,
      SAME_A.id,
      NEW.id,
      OLD.id,
    ]);
  });
});

describe("insertJobSorted", () => {
  it("inserts in the right place without mutating the input", () => {
    const column = [NEW, OLD];
    const next = insertJobSorted(column, SAME_A);
    expect(next.map((item) => item.id)).toEqual([SAME_A.id, NEW.id, OLD.id]);
    expect(column.map((item) => item.id)).toEqual([NEW.id, OLD.id]);
    expect(next).not.toBe(column);
  });

  it("does not duplicate an existing id", () => {
    expect(insertJobSorted([NEW, OLD], NEW).map((item) => item.id)).toEqual([NEW.id, OLD.id]);
  });
});

describe("removeJob", () => {
  it("removes only the matching id and returns a new array", () => {
    const column = [NEW, OLD];
    const next = removeJob(column, NEW.id);
    expect(next.map((item) => item.id)).toEqual([OLD.id]);
    expect(column).toHaveLength(2);
    expect(next).not.toBe(column);
  });
});

describe("moveStats", () => {
  const byStatus = {
    new: 3,
    saved: 2,
    applied: 0,
    screening: 0,
    interview: 0,
    offer: 0,
    rejected: 0,
  };

  it("decrements the source and increments the target", () => {
    expect(moveStats(byStatus, "new", "applied")).toMatchObject({ new: 2, applied: 1 });
    expect(byStatus.new).toBe(3);
  });

  it("returns the same object for a same-status move", () => {
    expect(moveStats(byStatus, "new", "new")).toBe(byStatus);
  });

  it("never drops a count below zero", () => {
    expect(moveStats({ ...byStatus, saved: 0 }, "saved", "new").saved).toBe(0);
  });
});
