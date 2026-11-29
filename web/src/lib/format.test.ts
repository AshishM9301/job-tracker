import { describe, expect, it } from "vitest";

import { formatDateOnly, formatDateTimeUtc } from "./format";

describe("formatDateTimeUtc", () => {
  it("formats a fixed timestamp deterministically in UTC with en-GB", () => {
    expect(formatDateTimeUtc("2026-11-20T10:00:00.000Z")).toBe("20/11/2026 10:00:00 UTC");
  });

  it("renders the same instant from a non-UTC offset identically", () => {
    expect(formatDateTimeUtc("2026-11-20T12:00:00+02:00")).toBe(
      formatDateTimeUtc("2026-11-20T10:00:00.000Z"),
    );
  });
});

describe("formatDateOnly", () => {
  it("returns the stored YYYY-MM-DD value without a timezone shift", () => {
    expect(formatDateOnly("2026-11-01")).toBe("2026-11-01");
  });
});
