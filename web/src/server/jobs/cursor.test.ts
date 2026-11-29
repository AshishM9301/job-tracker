import { TRPCError } from "@trpc/server";
import { describe, expect, it } from "vitest";

import { jobStatusSchema } from "../trpc/contracts";

import {
  cursorFromRow,
  decodeCursor,
  encodeCursor,
  keysetPredicate,
  type CursorPayload,
  type JobSortDir,
  type JobSortKey,
} from "./cursor";

const UUID = "00000000-0000-4000-8000-000000000001";
const SORTS: readonly JobSortKey[] = ["created_at", "posted_date", "company", "title", "status"];
const DIRS: readonly JobSortDir[] = ["asc", "desc"];

function valueFor(sort: JobSortKey): string | null {
  switch (sort) {
    case "created_at":
      return "2026-11-20T10:00:00.123456Z";
    case "posted_date":
      return "2026-11-10";
    case "company":
      return "acme, inc.";
    case "title":
      return "backend engineer";
    case "status":
      return "applied";
  }
}

function payloadFor(sort: JobSortKey, dir: JobSortDir, value = valueFor(sort)): CursorPayload {
  if (sort === "posted_date") return { v: 1, sort, dir, value, id: UUID };
  if (sort === "status") {
    const parsed = jobStatusSchema.safeParse(value);
    if (!parsed.success) throw new Error("bad status value");
    return { v: 1, sort, dir, value: parsed.data, id: UUID };
  }
  return { v: 1, sort, dir, value: value ?? "", id: UUID };
}

function expectBad(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("BAD_REQUEST");
    return;
  }
  throw new Error("Expected BAD_REQUEST");
}

describe("cursor", () => {
  it("round-trips every sort and direction", () => {
    for (const sort of SORTS) {
      for (const dir of DIRS) {
        const payload = payloadFor(sort, dir);
        expect(decodeCursor(encodeCursor(payload), sort, dir)).toEqual(payload);
      }
    }
  });

  it("round-trips a null posted_date value", () => {
    const payload = payloadFor("posted_date", "desc", null);
    expect(decodeCursor(encodeCursor(payload), "posted_date", "desc")).toEqual(payload);
    const fromRow = cursorFromRow({ id: UUID, cursorValue: null }, "posted_date", "asc");
    expect(decodeCursor(fromRow, "posted_date", "asc").value).toBeNull();
  });

  it("builds a cursor from selected row values", () => {
    for (const sort of SORTS) {
      const cursor = cursorFromRow({ id: UUID, cursorValue: valueFor(sort) }, sort, "desc");
      expect(decodeCursor(cursor, sort, "desc").value).toBe(valueFor(sort));
    }
  });

  it("rejects invalid base64, JSON and schema", () => {
    expectBad(() => decodeCursor("!!!", "created_at", "desc"));
    expectBad(() => decodeCursor(Buffer.from("{", "utf8").toString("base64url"), "created_at", "desc"));
    expectBad(() =>
      decodeCursor(
        Buffer.from(JSON.stringify({ v: 2, sort: "created_at", dir: "desc", id: UUID, value: "x" }), "utf8").toString("base64url"),
        "created_at",
        "desc",
      ),
    );
    expectBad(() => decodeCursor("x".repeat(501), "created_at", "desc"));
  });

  it("rejects a non-UUID id and mismatched sort/dir", () => {
    const bad = Buffer.from(
      JSON.stringify({ v: 1, sort: "created_at", dir: "desc", id: "not-a-uuid", value: "2026-11-20T10:00:00.000000Z" }),
      "utf8",
    ).toString("base64url");
    expectBad(() => decodeCursor(bad, "created_at", "desc"));

    const encoded = encodeCursor(payloadFor("company", "asc"));
    expectBad(() => decodeCursor(encoded, "title", "asc"));
    expectBad(() => decodeCursor(encoded, "company", "desc"));
  });

  it("builds a predicate for every sort, including the NULL tail", () => {
    for (const sort of SORTS) {
      for (const dir of DIRS) {
        expect(keysetPredicate(sort, dir, payloadFor(sort, dir))).toBeDefined();
      }
    }
    expect(
      keysetPredicate("posted_date", "desc", payloadFor("posted_date", "desc", null)),
    ).toBeDefined();
  });
});
