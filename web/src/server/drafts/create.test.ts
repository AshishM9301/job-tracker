import { TRPCError } from "@trpc/server";
import { describe, expect, it } from "vitest";

import { buildDraft } from "@/lib/drafts";

import { createDraftForJob, type DraftJobRecord } from "./create";
import { DraftTransportError } from "./gmail";

const JOB_ID = "00000000-0000-4000-8000-000000000001";

function makeJob(overrides: Partial<DraftJobRecord> = {}): DraftJobRecord {
  return {
    id: JOB_ID,
    title: "Engineer",
    company: "Acme",
    location: null,
    link: null,
    applyEmail: "jobs@example.invalid",
    draftId: null,
    ...overrides,
  };
}

describe("createDraftForJob", () => {
  it("returns the stored id and makes no Gmail call when a draft already exists", async () => {
    let createCalls = 0;
    let updateCalls = 0;
    const result = await createDraftForJob(JOB_ID, {
      loadJob: async () => makeJob({ draftId: "draft-existing" }),
      create: async () => {
        createCalls += 1;
        return "draft-new";
      },
      updateDraftId: async () => {
        updateCalls += 1;
        return "draft-new";
      },
    });

    expect(result).toEqual({ created: false, draftId: "draft-existing" });
    expect(createCalls).toBe(0);
    expect(updateCalls).toBe(0);
  });

  it("rejects a missing job with NOT_FOUND", async () => {
    await expect(createDraftForJob(JOB_ID, { loadJob: async () => null })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it.each(["", "not-an-email"])(
    "rejects apply email %j with BAD_REQUEST and no Gmail call",
    async (applyEmail) => {
      let createCalls = 0;
      await expect(
        createDraftForJob(JOB_ID, {
          loadJob: async () => makeJob({ applyEmail }),
          create: async () => {
            createCalls += 1;
            return "draft-new";
          },
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(createCalls).toBe(0);
    },
  );

  it("builds the same preview once and stores only the draft id", async () => {
    const job = makeJob();
    const seen: unknown[] = [];
    const updateIds: string[] = [];
    const result = await createDraftForJob(JOB_ID, {
      loadJob: async () => job,
      create: async (preview) => {
        seen.push(preview);
        return "draft-9";
      },
      updateDraftId: async (id, draftId) => {
        updateIds.push(id);
        expect(draftId).toBe("draft-9");
        return draftId;
      },
    });

    expect(result).toEqual({ created: true, draftId: "draft-9" });
    expect(seen).toEqual([
      buildDraft({ title: job.title, company: job.company, location: null, link: null, applyEmail: job.applyEmail as string }),
    ]);
    expect(updateIds).toEqual([JOB_ID]);
  });

  it("shares one Gmail call between concurrent clicks for the same job", async () => {
    let createCalls = 0;
    const deps = {
      loadJob: async () => makeJob(),
      create: async () => {
        createCalls += 1;
        await Promise.resolve();
        return "draft-1";
      },
      updateDraftId: async (_id: string, draftId: string) => draftId,
    };

    const [first, second] = await Promise.all([
      createDraftForJob(JOB_ID, deps),
      createDraftForJob(JOB_ID, deps),
    ]);

    expect(createCalls).toBe(1);
    expect(first).toEqual({ created: true, draftId: "draft-1" });
    expect(second).toEqual(first);

    // The single-flight entry is removed, so later clicks still reach Gmail.
    await createDraftForJob(JOB_ID, deps);
    expect(createCalls).toBe(2);
  });

  it("handles a lost update race by returning the stored id with created: false", async () => {
    const result = await createDraftForJob(JOB_ID, {
      loadJob: async () => makeJob(),
      create: async () => "draft-new",
      updateDraftId: async () => null,
      reReadDraftId: async () => "draft-winner",
    });
    expect(result).toEqual({ created: false, draftId: "draft-winner" });
  });

  it("does not write to the database when Gmail fails", async () => {
    let updateCalls = 0;
    await expect(
      createDraftForJob(JOB_ID, {
        loadJob: async () => makeJob(),
        create: async () => {
          throw new DraftTransportError();
        },
        updateDraftId: async () => {
          updateCalls += 1;
          return "draft-new";
        },
      }),
    ).rejects.toBeInstanceOf(DraftTransportError);
    expect(updateCalls).toBe(0);
  });

  it("uses TRPCError for user-facing validation failures", async () => {
    try {
      await createDraftForJob(JOB_ID, { loadJob: async () => null });
      throw new Error("expected a failure");
    } catch (error) {
      expect(error).toBeInstanceOf(TRPCError);
    }
  });
});
