import { describe, expect, it } from "vitest";

import { derivePaginationState } from "./pagination";

describe("derivePaginationState", () => {
  it("keeps a stable cursor and both navigation directions", () => {
    expect(
      derivePaginationState({
        nextCursor: "cursor-1",
        isPlaceholderData: false,
        isFetching: false,
        previousCount: 2,
      }),
    ).toEqual({ nextCursor: "cursor-1", hasNext: true, hasPrevious: true });
  });

  it("hides the cursor and disables navigation for placeholder data", () => {
    expect(
      derivePaginationState({
        nextCursor: "cursor-1",
        isPlaceholderData: true,
        isFetching: false,
        previousCount: 2,
      }),
    ).toEqual({ nextCursor: null, hasNext: false, hasPrevious: false });
  });

  it("hides the cursor and disables navigation while fetching", () => {
    expect(
      derivePaginationState({
        nextCursor: "cursor-1",
        isPlaceholderData: false,
        isFetching: true,
        previousCount: 2,
      }),
    ).toEqual({ nextCursor: null, hasNext: false, hasPrevious: false });
  });

  it("has no next or previous on the first page", () => {
    expect(
      derivePaginationState({
        nextCursor: null,
        isPlaceholderData: false,
        isFetching: false,
        previousCount: 0,
      }),
    ).toEqual({ nextCursor: null, hasNext: false, hasPrevious: false });
  });
});
