import { describe, expect, it } from "vitest";

import { CSV_HEADER, csvFilename, escapeCsvField, jobsToCsv, type CsvJobRow } from "./csv";

function row(overrides: Partial<CsvJobRow> = {}): CsvJobRow {
  return {
    title: "Backend Engineer",
    company: "Acme, Inc. \"North\"",
    location: "Remote",
    link: "https://www.linkedin.com/jobs/view/1001",
    source: "linkedin",
    status: "applied",
    postedDate: null,
    appliedAt: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

describe("escapeCsvField", () => {
  it("leaves plain fields unchanged", () => {
    expect(escapeCsvField("plain text")).toBe("plain text");
  });

  it("emits empty strings for null, undefined and empty", () => {
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(undefined)).toBe("");
    expect(escapeCsvField("")).toBe("");
  });

  it("quotes commas, quotes, CR and LF and doubles inner quotes", () => {
    expect(escapeCsvField('Acme, Inc. "North"')).toBe('"Acme, Inc. ""North"""');
    expect(escapeCsvField("a\rb")).toBe('"a\rb"');
    expect(escapeCsvField("a\nb")).toBe('"a\nb"');
  });
});

describe("jobsToCsv", () => {
  it("writes the exact header and a trailing CRLF", () => {
    const csv = jobsToCsv([]);
    expect(csv).toBe(`${CSV_HEADER}\r\n`);
    expect(CSV_HEADER).toBe(
      "Title,Company,Location,Link,Source,Status,Posted date,Applied at,Created at",
    );
  });

  it("writes one row per job with CRLF endings", () => {
    const csv = jobsToCsv([row(), row({ title: "Second", link: null, location: null })]);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(
      'Backend Engineer,"Acme, Inc. ""North""",Remote,https://www.linkedin.com/jobs/view/1001,linkedin,applied,,,2026-11-20T10:00:00.000Z',
    );
    expect(lines[2]).toBe('Second,"Acme, Inc. ""North""",,,linkedin,applied,,,2026-11-20T10:00:00.000Z');
  });

  it("keeps the stored link unchanged", () => {
    const link = "https://www.linkedin.com/jobs/view/1001";
    expect(jobsToCsv([row()])).toContain(link);
    expect(jobsToCsv([row()])).not.toMatch(/utm_|trk/);
  });
});

describe("csvFilename", () => {
  it("uses the UTC date", () => {
    expect(csvFilename(new Date("2026-11-28T23:30:00Z"))).toBe("jobs-2026-11-28.csv");
  });
});
