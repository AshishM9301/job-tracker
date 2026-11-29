import { describe, expect, it } from "vitest";

import { normalizeNotes } from "./notes";

describe("normalizeNotes", () => {
  it("turns blank values into null", () => {
    expect(normalizeNotes(null)).toBeNull();
    expect(normalizeNotes(undefined)).toBeNull();
    expect(normalizeNotes("")).toBeNull();
    expect(normalizeNotes("   ")).toBeNull();
    expect(normalizeNotes("\n\t")).toBeNull();
  });

  it("preserves non-blank text unchanged", () => {
    expect(normalizeNotes("hello")).toBe("hello");
    expect(normalizeNotes("  hello  ")).toBe("  hello  ");
    expect(normalizeNotes("line one\nline two")).toBe("line one\nline two");
  });
});
