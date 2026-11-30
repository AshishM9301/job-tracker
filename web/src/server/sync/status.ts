/** Read and validate the sync status hash. Malformed data maps to null. */
import { readSyncHash } from "./client";

import { syncStatusSchema, type SyncStatus, type SyncStatusOutput } from "../trpc/contracts";

const ALLOWED_FIELDS = new Set([
  "state",
  "requestId",
  "queuedAt",
  "startedAt",
  "finishedAt",
  "runId",
  "fetched",
  "retried",
  "skippedByFilter",
  "skippedByLlm",
  "llmFailed",
  "jobsInserted",
  "jobsUpdated",
  "lastErrorClass",
]);

const COUNT_FIELDS = [
  "fetched",
  "retried",
  "skippedByFilter",
  "skippedByLlm",
  "llmFailed",
  "jobsInserted",
  "jobsUpdated",
] as const;

const STRING_FIELDS = ["requestId", "queuedAt", "startedAt", "finishedAt", "runId", "lastErrorClass"] as const;

function nullableString(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

function count(value: string | undefined): number {
  if (value === undefined || value === "") return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : -1; // zod rejects non-negative-int violations
}

/** Parse a Redis hash (RESP3 Map or legacy record) into the public status. */
export function parseSyncStatus(
  raw: Record<string, string> | Map<string, string> | null | undefined,
): SyncStatus | null {
  if (!raw) return null;
  const entries: Array<[string, string]> =
    raw instanceof Map ? Array.from(raw.entries()) : Object.entries(raw);
  const values: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!ALLOWED_FIELDS.has(key) || typeof value !== "string") return null;
    values[key] = value;
  }
  if (values.state === undefined) return null;

  const candidate: Record<string, unknown> = { state: values.state };
  for (const field of STRING_FIELDS) candidate[field] = nullableString(values[field]);
  for (const field of COUNT_FIELDS) candidate[field] = count(values[field]);

  const parsed = syncStatusSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export async function readSyncStatus(): Promise<SyncStatusOutput> {
  try {
    return { available: true, status: parseSyncStatus(await readSyncHash()) };
  } catch {
    // Redis down: this is a normal result, not a server error.
    return { available: false, status: null };
  }
}
