/** Pure diff of a partial update against the locked row. */
import { TRPCError } from "@trpc/server";

import { normalizeNotes } from "@/lib/notes";
import type { z } from "zod";

import type { JobRow } from "../db/schema";
import type { jobUpdateInputSchema } from "../trpc/contracts";
import { parseDateOnly } from "./filters";

type JobUpdateInput = Omit<z.infer<typeof jobUpdateInputSchema>, "id">;

const UPDATABLE_FIELDS = [
  "title",
  "company",
  "location",
  "link",
  "applyEmail",
  "postedDate",
  "notes",
] as const;

export type JobPatch = Partial<
  Pick<JobRow, "title" | "company" | "location" | "link" | "applyEmail" | "postedDate" | "notes">
>;

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

/** Return only fields whose supplied value actually differs from the row. */
export function buildJobPatch(input: JobUpdateInput, current: JobRow): JobPatch {
  if (!UPDATABLE_FIELDS.some((field) => input[field] !== undefined)) {
    badRequest("No fields to update.");
  }

  const patch: JobPatch = {};

  if (input.title !== undefined && input.title !== current.title) patch.title = input.title;
  if (input.company !== undefined && input.company !== current.company) patch.company = input.company;
  if (input.location !== undefined && input.location !== current.location) {
    patch.location = input.location;
  }
  if (input.link !== undefined && input.link !== current.link) patch.link = input.link;
  if (input.applyEmail !== undefined && input.applyEmail !== current.applyEmail) {
    patch.applyEmail = input.applyEmail;
  }

  if (input.postedDate !== undefined) {
    if (input.postedDate === null) {
      if (current.postedDate !== null) patch.postedDate = null;
    } else {
      if (!parseDateOnly(input.postedDate)) badRequest("Invalid posted date.");
      const dateOnly = input.postedDate;
      if (dateOnly !== current.postedDate) patch.postedDate = dateOnly;
    }
  }

  if (input.notes !== undefined) {
    const notes = normalizeNotes(input.notes);
    if (notes !== current.notes) patch.notes = notes;
  }

  return patch;
}
