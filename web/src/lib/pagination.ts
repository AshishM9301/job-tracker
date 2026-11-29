export interface PaginationStateInput {
  nextCursor: string | null | undefined;
  isPlaceholderData: boolean;
  isFetching: boolean;
  previousCount: number;
}

export interface PaginationState {
  nextCursor: string | null;
  hasNext: boolean;
  hasPrevious: boolean;
}

/**
 * Hide a stale page's cursor while data is being replaced, and keep both
 * navigation buttons disabled until the new page is settled.
 */
export function derivePaginationState(input: PaginationStateInput): PaginationState {
  const blocked = input.isPlaceholderData || input.isFetching;
  const nextCursor = blocked ? null : (input.nextCursor ?? null);
  return {
    nextCursor,
    hasNext: nextCursor !== null,
    hasPrevious: !blocked && input.previousCount > 0,
  };
}
