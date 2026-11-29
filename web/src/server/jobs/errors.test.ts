import { describe, expect, it } from "vitest";

import { isUniqueViolation } from "./errors";

const CONSTRAINT = "jobs_link_unique";

describe("isUniqueViolation", () => {
  it("matches code 23505 with the exact constraint", () => {
    expect(isUniqueViolation({ code: "23505", constraint: CONSTRAINT }, CONSTRAINT)).toBe(true);
  });

  it("matches a message fallback when no constraint field is present", () => {
    expect(
      isUniqueViolation(
        { code: "23505", message: `duplicate key value violates unique constraint "${CONSTRAINT}"` },
        CONSTRAINT,
      ),
    ).toBe(true);
  });

  it("walks nested causes", () => {
    expect(
      isUniqueViolation(
        {
          name: "DrizzleQueryError",
          cause: { cause: { code: "23505", constraint: CONSTRAINT } },
        },
        CONSTRAINT,
      ),
    ).toBe(true);
  });

  it("rejects other codes, non-errors and unrelated constraints", () => {
    expect(isUniqueViolation({ code: "23503", constraint: CONSTRAINT }, CONSTRAINT)).toBe(false);
    expect(isUniqueViolation({ code: "23505", constraint: "jobs_dedupe_key_unique" }, CONSTRAINT)).toBe(false);
    expect(isUniqueViolation(null, CONSTRAINT)).toBe(false);
    expect(isUniqueViolation("23505: jobs_link_unique", CONSTRAINT)).toBe(false);
    expect(isUniqueViolation(undefined, CONSTRAINT)).toBe(false);
  });
});
