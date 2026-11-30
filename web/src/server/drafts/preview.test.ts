import { describe, expect, it } from "vitest";

import { buildDraft } from "@/lib/drafts";

import type { DraftJobRecord } from "./create";
import { getDraftPreview } from "./preview";

const JOB_ID = "00000000-0000-4000-8000-000000000002";

function makeJob(overrides: Partial<DraftJobRecord> = {}): DraftJobRecord {
  return {
    id: JOB_ID,
    title: "Engineer",
    company: "Acme",
    location: "Berlin",
    link: null,
    applyEmail: "jobs@example.invalid",
    draftId: null,
    ...overrides,
  };
}

describe("getDraftPreview", () => {
  it("returns the server-built preview and available: true", async () => {
    let checks = 0;
    const job = makeJob();
    const result = await getDraftPreview(JOB_ID, {
      loadJob: async () => job,
      tokenExists: async () => {
        checks += 1;
        return true;
      },
    });

    expect(result).toEqual({
      ...buildDraft({
        title: job.title,
        company: job.company,
        location: job.location,
        link: job.link,
        applyEmail: job.applyEmail as string,
      }),
      available: true,
    });
    expect(checks).toBe(1);
  });

  it("reports available: false without reading token contents", async () => {
    const result = await getDraftPreview(JOB_ID, {
      loadJob: async () => makeJob(),
      tokenExists: async () => false,
    });
    expect(result.available).toBe(false);
    expect(result.subject).toBe("Application: Engineer at Acme");
  });

  it("rejects a missing job with NOT_FOUND before checking the token", async () => {
    let checks = 0;
    await expect(
      getDraftPreview(JOB_ID, {
        loadJob: async () => null,
        tokenExists: async () => {
          checks += 1;
          return true;
        },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(checks).toBe(0);
  });

  it("rejects a missing application email with BAD_REQUEST before checking the token", async () => {
    let checks = 0;
    await expect(
      getDraftPreview(JOB_ID, {
        loadJob: async () => makeJob({ applyEmail: null }),
        tokenExists: async () => {
          checks += 1;
          return true;
        },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(checks).toBe(0);
  });
});
