import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { describe, expect, it } from "vitest";

import type { JobRow } from "../db/schema";
import type { jobUpdateInputSchema } from "../trpc/contracts";
import { buildJobPatch } from "./patch";

type UpdateInput = Omit<z.infer<typeof jobUpdateInputSchema>, "id">;

const current: JobRow = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Backend Engineer",
  company: "Acme",
  location: "Remote",
  link: "https://example.com/jobs/a",
  applyEmail: "apply@acme.example",
  source: "linkedin",
  postedDate: "2026-11-01",
  emailId: "email-a",
  status: "new",
  notes: "existing",
  dedupeKey: "task6-a",
  createdAt: new Date("2026-11-20T10:00:00Z"),
  updatedAt: new Date("2026-11-20T10:00:00Z"),
  appliedAt: null,
  draftId: null,
};

function expectBad(input: UpdateInput): void {
  try {
    buildJobPatch(input, current);
  } catch (error) {
    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("BAD_REQUEST");
    return;
  }
  throw new Error("Expected BAD_REQUEST");
}

describe("buildJobPatch", () => {
  it("rejects an empty patch", () => {
    expectBad({});
    const idOnly = { id: current.id };
    expectBad(idOnly as unknown as UpdateInput);
  });

  it("returns an empty patch when all provided values are unchanged", () => {
    expect(
      buildJobPatch(
        {
          title: current.title,
          company: current.company,
          location: current.location,
          link: current.link,
          applyEmail: current.applyEmail,
          postedDate: current.postedDate,
          notes: current.notes,
        },
        current,
      ),
    ).toEqual({});
  });

  it("includes changed scalar fields only", () => {
    expect(
      buildJobPatch(
        {
          title: "Senior Backend Engineer",
          company: "Acme Corp",
          location: null,
          link: "https://example.com/jobs/a2",
          applyEmail: "hiring@acme.example",
        },
        current,
      ),
    ).toEqual({
      title: "Senior Backend Engineer",
      company: "Acme Corp",
      location: null,
      link: "https://example.com/jobs/a2",
      applyEmail: "hiring@acme.example",
    });
  });

  it("normalizes blank notes to null and preserves non-blank notes", () => {
    expect(buildJobPatch({ notes: "" }, current)).toEqual({ notes: null });
    expect(buildJobPatch({ notes: "   " }, current)).toEqual({ notes: null });
    expect(buildJobPatch({ notes: "new note" }, current)).toEqual({ notes: "new note" });
    expect(buildJobPatch({ notes: "  hello  " }, current)).toEqual({ notes: "  hello  " });
  });

  it("clears postedDate with null and includes a valid date", () => {
    expect(buildJobPatch({ postedDate: null }, current)).toEqual({ postedDate: null });
    expect(buildJobPatch({ postedDate: "2026-12-01" }, current)).toEqual({
      postedDate: "2026-12-01",
    });
    expect(buildJobPatch({ postedDate: "2026-11-01" }, current)).toEqual({});
    expectBad({ postedDate: "2026-02-31" });
  });

  it("never treats undefined fields as values", () => {
    expect(
      buildJobPatch(
        {
          title: current.title,
          location: undefined,
          notes: undefined,
          postedDate: undefined,
        },
        current,
      ),
    ).toEqual({});
  });
});
