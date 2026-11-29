import { describe, expect, it } from "vitest";

import {
  parseJobListSearchParams,
  serializeJobListSearchParams,
  type JobListParams,
} from "./job-list-params";

function parse(query: string): JobListParams {
  return parseJobListSearchParams(new URLSearchParams(query));
}

describe("parseJobListSearchParams", () => {
  it("uses defaults for an empty URL", () => {
    expect(parse("")).toEqual({ sort: "created_at", dir: "desc", limit: 50 });
  });

  it("reads repeated array params and single values", () => {
    expect(
      parse(
        "q=%20Acme%20&status=applied&status=offer&source=linkedin&source=indeed&company=Acme&from=2026-11-21&to=2026-11-23&sort=title&dir=asc&limit=25&cursor=abc",
      ),
    ).toEqual({
      q: "Acme",
      status: ["applied", "offer"],
      source: ["linkedin", "indeed"],
      company: ["Acme"],
      from: "2026-11-21",
      to: "2026-11-23",
      sort: "title",
      dir: "asc",
      limit: 25,
      cursor: "abc",
    });
  });

  it("drops invalid values and deduplicates arrays", () => {
    expect(
      parse(
        "q=%20&status=nope&status=applied&status=applied&source=&source=a&source=a&company=%20&company=B&company=B&from=2026-02-31&to=nope&sort=nope&dir=sideways&limit=0&cursor=",
      ),
    ).toEqual({
      status: ["applied"],
      source: ["a"],
      company: ["B"],
      sort: "created_at",
      dir: "desc",
      limit: 50,
    });
  });

  it("drops oversized limits and keeps a valid cursor untouched", () => {
    expect(parse("limit=101&cursor=aB_-1")).toMatchObject({ limit: 50, cursor: "aB_-1" });
  });
});

describe("serializeJobListSearchParams", () => {
  it("omits defaults and empty values", () => {
    expect(serializeJobListSearchParams({})).toBe("");
    expect(
      serializeJobListSearchParams({
        q: "  ",
        status: [],
        source: [],
        company: ["  "],
        sort: "created_at",
        dir: "desc",
        limit: 50,
      }),
    ).toBe("");
  });

  it("emits stable repeated params in a fixed order", () => {
    const state: JobListParams = {
      q: "Acme",
      status: ["offer", "applied"],
      source: ["indeed"],
      company: ['Acme, Inc. "North"'],
      from: "2026-11-21",
      to: "2026-11-23",
      sort: "title",
      dir: "asc",
      limit: 25,
      cursor: "opaque",
    };
    const once = serializeJobListSearchParams(state);
    const twice = serializeJobListSearchParams({ ...state, status: [...(state.status ?? [])].reverse() });
    expect(once).not.toBe(twice);
    expect(serializeJobListSearchParams(state)).toBe(once);
    expect(once).toContain("status=offer&status=applied");
    expect(once).toContain("company=Acme%2C+Inc.+%22North%22");
  });

  it("round-trips a full state including the cursor", () => {
    const state: JobListParams = {
      q: "engineer",
      status: ["applied"],
      source: ["linkedin"],
      company: ["Acme"],
      from: "2026-11-20",
      to: "2026-11-25",
      sort: "company",
      dir: "asc",
      limit: 100,
      cursor: "eyJ2IjoxfQ",
    };
    expect(parse(serializeJobListSearchParams(state))).toEqual(state);
  });
});
