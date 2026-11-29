import { describe, expect, it } from "vitest";

import { jobStatusSchema } from "@/server/trpc/contracts";

import { isJobStatus, JOB_STATUS_ORDER } from "./job-status";

describe("JOB_STATUS_ORDER", () => {
  it("has exactly the seven lifecycle values in order", () => {
    expect([...JOB_STATUS_ORDER]).toEqual([
      "new",
      "saved",
      "applied",
      "screening",
      "interview",
      "offer",
      "rejected",
    ]);
  });

  it("matches the contract enum options", () => {
    expect([...JOB_STATUS_ORDER]).toEqual(jobStatusSchema.options);
  });
});

describe("isJobStatus", () => {
  it("accepts every status in the order", () => {
    for (const status of JOB_STATUS_ORDER) expect(isJobStatus(status)).toBe(true);
  });

  it("rejects unknown, empty and null values", () => {
    expect(isJobStatus("unknown")).toBe(false);
    expect(isJobStatus("")).toBe(false);
    expect(isJobStatus(null)).toBe(false);
  });
});
