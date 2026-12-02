import { describe, expect, it } from "vitest";

import type { JobSummary } from "@/server/trpc/contracts";

import {
  boardListInput,
  canDropOnColumn,
  compareJobs,
  insertJobSorted,
  moveStats,
  planOptimisticMove,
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
    emailId: null,
    emailReceivedAt: null,
    updatedAt: createdAt,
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

describe("planOptimisticMove", () => {
  const byStatus = {
    new: 3,
    saved: 2,
    applied: 0,
    screening: 0,
    interview: 0,
    offer: 0,
    rejected: 0,
  };
  const sourceColumn = { status: "new" as const, items: [OLD, NEW] };
  const targetColumn = { status: "applied" as const, items: [SAME_A, SAME_B] };

  it("returns null when the target column data is undefined", () => {
    expect(planOptimisticMove(sourceColumn, undefined, byStatus, OLD.id, "applied")).toBeNull();
  });

  it("returns null when the source data is undefined", () => {
    expect(
      planOptimisticMove(undefined, targetColumn, byStatus, OLD.id, "applied"),
    ).toBeNull();
  });

  it("returns null when the job id is absent from the source", () => {
    expect(
      planOptimisticMove(
        sourceColumn,
        targetColumn,
        byStatus,
        "00000000-0000-4000-8000-000000000099",
        "applied",
      ),
    ).toBeNull();
  });

  it("returns null for a same-status move", () => {
    expect(planOptimisticMove(sourceColumn, targetColumn, byStatus, OLD.id, "new")).toBeNull();
  });

  it("removes from source, inserts sorted with the new status and moves stats without mutating inputs", () => {
    const mid = job("00000000-0000-4000-8000-000000000005", "2026-11-22T10:00:00.000Z");
    const source = { status: "new" as const, items: [mid, NEW] };
    const target = { status: "applied" as const, items: [SAME_A, SAME_B] };

    const plan = planOptimisticMove(source, target, byStatus, mid.id, "applied");

    expect(plan).not.toBeNull();
    expect(plan!.source.map((item) => item.id)).toEqual([NEW.id]);
    // createdAt DESC puts the moved job first; the equal timestamps break by id DESC.
    expect(plan!.target.map((item) => item.id)).toEqual([mid.id, SAME_B.id, SAME_A.id]);
    expect(plan!.target[0]!.status).toBe("applied");
    expect(plan!.stats).toMatchObject({ new: 2, applied: 1 });
    expect(source.items.map((item) => item.id)).toEqual([mid.id, NEW.id]);
    expect(target.items.map((item) => item.id)).toEqual([SAME_A.id, SAME_B.id]);
  });

  it("caps the target column at 100 cards", () => {
    const full = Array.from({ length: 100 }, (_, index) =>
      job(`10000000-0000-4000-8000-${String(index).padStart(12, "0")}`, "2026-11-01T10:00:00.000Z"),
    );
    const plan = planOptimisticMove(sourceColumn, { status: "applied" as const, items: full }, byStatus, NEW.id, "applied");

    expect(plan!.target).toHaveLength(100);
    expect(plan!.target[0]!.id).toBe(NEW.id);
    expect(plan!.target[0]!.status).toBe("applied");
    expect(plan!.target.some((item) => item.id === full[0]!.id)).toBe(false);
  });

  it("still plans the list move when stats are undefined", () => {
    const plan = planOptimisticMove(sourceColumn, targetColumn, undefined, OLD.id, "applied");

    expect(plan).toEqual({
      source: [NEW],
      target: [SAME_B, SAME_A, { ...OLD, status: "applied" }],
      stats: null,
    });
  });
});

describe("canDropOnColumn", () => {
  it("is false for a null source, a same-status drop and a disabled column", () => {
    expect(canDropOnColumn(null, "applied", false)).toBe(false);
    expect(canDropOnColumn("new", "new", false)).toBe(false);
    expect(canDropOnColumn("new", "applied", true)).toBe(false);
  });

  it("is true only for a different status while enabled", () => {
    expect(canDropOnColumn("new", "applied", false)).toBe(true);
  });
});
