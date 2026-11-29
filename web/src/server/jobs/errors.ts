/**
 * Detect a Postgres unique violation (23505) for a named constraint.
 * Drizzle/pg may wrap the original error, so follow `cause` as well.
 */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current !== null && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const candidate = current as {
      code?: unknown;
      constraint?: unknown;
      message?: unknown;
      detail?: unknown;
      cause?: unknown;
    };
    const namesConstraint =
      candidate.constraint === constraint ||
      (typeof candidate.message === "string" && candidate.message.includes(constraint)) ||
      (typeof candidate.detail === "string" && candidate.detail.includes(constraint));
    if (candidate.code === "23505" && namesConstraint) return true;
    current = candidate.cause;
  }
  return false;
}
