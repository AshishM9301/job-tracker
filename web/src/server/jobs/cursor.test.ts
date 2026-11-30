import { TRPCError } from "@trpc/server";
import { PgDialect } from "drizzle-orm/pg-core";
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
const dialect = new PgDialect();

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

function rawCursor(payload: object): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function predicateQuery(sort: JobSortKey, dir: JobSortDir, value: string | null) {
  const predicate = keysetPredicate(sort, dir, payloadFor(sort, dir, value));
  expect(predicate).toBeDefined();
  return dialect.sqlToQuery(predicate!);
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

describe("cursor value validation", () => {
  it("rejects impossible timestamps", () => {
    for (const value of ["2026-13-40T25:61:61.000000Z", "2026-02-31T10:00:00.000000Z"]) {
      const raw = rawCursor({ v: 1, sort: "created_at", dir: "desc", id: UUID, value });
      expectBad(() => decodeCursor(raw, "created_at", "desc"));
    }
  });

  it("rejects impossible dates", () => {
    const raw = rawCursor({ v: 1, sort: "posted_date", dir: "desc", id: UUID, value: "2026-02-31" });
    expectBad(() => decodeCursor(raw, "posted_date", "desc"));
  });

  it("rejects mixed-case company and title values", () => {
    for (const [sort, value] of [
      ["company", "Acme"],
      ["title", "Backend Engineer"],
    ] as const) {
      const raw = rawCursor({ v: 1, sort, dir: "desc", id: UUID, value });
      expectBad(() => decodeCursor(raw, sort, "desc"));
    }
  });

  it("accepts real leap-day timestamps and dates", () => {
    const timestamp = "2024-02-29T23:59:59.123456Z";
    expect(
      decodeCursor(encodeCursor(payloadFor("created_at", "desc", timestamp)), "created_at", "desc").value,
    ).toBe(timestamp);

    const date = "2024-02-29";
    expect(
      decodeCursor(encodeCursor(payloadFor("posted_date", "desc", date)), "posted_date", "desc").value,
    ).toBe(date);
  });

  it("rejects year-zero timestamps and dates", () => {
    for (const value of [
      "0000-01-01T00:00:00.000000Z",
      "0000-12-31T23:59:59.999999Z",
    ]) {
      const raw = rawCursor({ v: 1, sort: "created_at", dir: "desc", id: UUID, value });
      expectBad(() => decodeCursor(raw, "created_at", "desc"));
      expectBad(() => encodeCursor(payloadFor("created_at", "desc", value)));
    }

    for (const value of ["0000-01-01", "0000-12-31"]) {
      const raw = rawCursor({ v: 1, sort: "posted_date", dir: "desc", id: UUID, value });
      expectBad(() => decodeCursor(raw, "posted_date", "desc"));
      expectBad(() => encodeCursor(payloadFor("posted_date", "desc", value)));
    }
  });

  it("accepts the year-one boundary", () => {
    const timestamp = "0001-01-01T00:00:00.000000Z";
    expect(
      decodeCursor(encodeCursor(payloadFor("created_at", "desc", timestamp)), "created_at", "desc").value,
    ).toBe(timestamp);

    const date = "0001-01-01";
    expect(
      decodeCursor(encodeCursor(payloadFor("posted_date", "desc", date)), "posted_date", "desc").value,
    ).toBe(date);
  });
});

describe("keysetPredicate SQL", () => {
  it("compares created_at descending and ties by id descending", () => {
    const value = "2026-11-20T10:00:00.123456Z";
    const query = predicateQuery("created_at", "desc", value);

    expect(query.sql).toContain('"jobs"."created_at" < $1::timestamptz');
    expect(query.sql).toContain('"jobs"."created_at" = $2::timestamptz');
    expect(query.sql).toContain('"jobs"."id" < $3::uuid');
    expect(query.params).toEqual([value, value, UUID]);
  });

  it("compares created_at ascending and ties by id ascending", () => {
    const value = "2026-11-20T10:00:00.123456Z";
    const query = predicateQuery("created_at", "asc", value);

    expect(query.sql).toContain('"jobs"."created_at" > $1::timestamptz');
    expect(query.sql).toContain('"jobs"."created_at" = $2::timestamptz');
    expect(query.sql).toContain('"jobs"."id" > $3::uuid');
    expect(query.params).toEqual([value, value, UUID]);
  });

  it("keeps only the NULL tail and id tiebreaker for a null posted_date", () => {
    const query = predicateQuery("posted_date", "desc", null);

    expect(query.sql).toContain('"jobs"."posted_date" is null');
    expect(query.sql).toContain('"jobs"."id" < $1::uuid');
    expect(query.sql).not.toContain("::date");
    expect(query.params).toEqual([UUID]);
  });

  it("includes the date comparison, equality, NULL tail and id tiebreaker for a real date", () => {
    const value = "2026-11-10";
    const query = predicateQuery("posted_date", "desc", value);

    expect(query.sql).toContain('"jobs"."posted_date" < $1::date');
    expect(query.sql).toContain('"jobs"."posted_date" = $2::date');
    expect(query.sql).toContain('"jobs"."posted_date" is null');
    expect(query.sql).toContain('"jobs"."id" < $3::uuid');
    expect(query.params).toEqual([value, value, UUID]);
  });

  it("lowercases company and title values and ties by id", () => {
    const company = "acme, inc.";
    const byCompany = predicateQuery("company", "desc", company);
    expect(byCompany.sql).toContain('lower("jobs"."company") < $1');
    expect(byCompany.sql).toContain('lower("jobs"."company") = $2');
    expect(byCompany.sql).toContain('"jobs"."id" < $3::uuid');
    expect(byCompany.params).toEqual([company, company, UUID]);

    const title = "backend engineer";
    const byTitle = predicateQuery("title", "asc", title);
    expect(byTitle.sql).toContain('lower("jobs"."title") > $1');
    expect(byTitle.sql).toContain('lower("jobs"."title") = $2');
    expect(byTitle.sql).toContain('"jobs"."id" > $3::uuid');
    expect(byTitle.params).toEqual([title, title, UUID]);
  });

  it("casts status values to job_status and ties by id", () => {
    const query = predicateQuery("status", "desc", "applied");

    expect(query.sql).toContain('"jobs"."status" < $1::job_status');
    expect(query.sql).toContain('"jobs"."status" = $2::job_status');
    expect(query.sql).toContain('"jobs"."id" < $3::uuid');
    expect(query.params).toEqual(["applied", "applied", UUID]);
  });
});
