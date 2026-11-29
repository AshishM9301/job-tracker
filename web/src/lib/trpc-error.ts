/** Read a tRPC error code from an unknown caught value, without leaking details. */
export function trpcErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const data = (error as { data?: { code?: unknown } }).data;
  return data && typeof data.code === "string" ? data.code : undefined;
}
