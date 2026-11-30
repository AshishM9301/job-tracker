/**
 * Server-only Redis client for manual sync requests.
 *
 * The client is lazy and injectable so unit tests use a fake. Connection and
 * command failures become a generic typed error: no URL, password or server
 * message is logged or returned to the caller.
 */
import { randomUUID } from "node:crypto";

import { createClient } from "redis";

import { syncRequestOutputSchema, type SyncRequestOutput } from "../trpc/contracts";

export const REQUESTS_KEY = "jobtracker:sync:requests";
export const MARKER_KEY = "jobtracker:sync:queued";
export const STATUS_KEY = "jobtracker:sync:status";
export const MARKER_TTL_SECONDS = 600;
export const QUEUED_STATUS_TTL_SECONDS = 600;

const CONNECT_TIMEOUT_MS = 2000;

export interface SyncRedis {
  connect(): Promise<unknown>;
  set(
    key: string,
    value: string,
    options: { condition: "NX"; expiration: { type: "EX"; value: number } },
  ): Promise<unknown>;
  hSet(key: string, values: Record<string, string>): Promise<unknown>;
  lPush(key: string, value: string): Promise<unknown>;
  hGetAll(key: string): Promise<Record<string, string> | Map<string, string> | null>;
  del(...keys: string[]): Promise<unknown>;
  /** Optional so read-only test fakes that predate the status TTL still satisfy the interface. */
  expire?(key: string, seconds: number): Promise<unknown>;
  on?(event: string, listener: () => void): unknown;
}

export type SyncClientFactory = () => SyncRedis;

export class SyncRedisUnavailableError extends Error {
  constructor() {
    super("Redis is unavailable");
    this.name = "SyncRedisUnavailableError";
  }
}

function defaultFactory(): SyncRedis {
  const url = process.env.REDIS_URL ?? "redis://redis:6379/0";
  const client = createClient({
    url,
    socket: { connectTimeout: CONNECT_TIMEOUT_MS, socketTimeout: CONNECT_TIMEOUT_MS, reconnectStrategy: false },
  });
  // node-redis emits errors asynchronously; an unhandled one would crash the server.
  client.on("error", () => {});
  return client as unknown as SyncRedis;
}

let factory: SyncClientFactory = defaultFactory;
let cached: SyncRedis | null = null;

/** Replace the factory in tests; passing null restores the real client. */
export function setSyncClientFactory(next: SyncClientFactory | null): void {
  factory = next ?? defaultFactory;
  cached = null;
}

async function connected(): Promise<SyncRedis> {
  if (cached) return cached;
  const client = factory();
  try {
    await client.connect();
  } catch {
    cached = null;
    throw new SyncRedisUnavailableError();
  }
  cached = client;
  return client;
}

async function withRedis<T>(work: (client: SyncRedis) => Promise<T>): Promise<T> {
  const client = await connected();
  try {
    return await work(client);
  } catch {
    // A later request must be able to reconnect instead of reusing a broken client.
    cached = null;
    throw new SyncRedisUnavailableError();
  }
}

/** Enqueue at most one manual batch. A second click while pending is a no-op. */
export async function requestSync(): Promise<SyncRequestOutput> {
  const requestId = randomUUID();
  const requestedAt = new Date().toISOString();
  try {
    return await withRedis(async (client) => {
      const marker = await client.set(MARKER_KEY, "1", {
        condition: "NX",
        expiration: { type: "EX", value: MARKER_TTL_SECONDS },
      });
      if (marker !== "OK") {
        return { queued: false, reason: "already_queued", requestId: null };
      }
      try {
        // Drop the previous run's fields so a partial enqueue cannot leave them behind.
        await client.del(STATUS_KEY);
        await client.hSet(STATUS_KEY, { state: "queued", requestId, queuedAt: requestedAt });
        await client.expire?.(STATUS_KEY, QUEUED_STATUS_TTL_SECONDS);
        await client.lPush(
          REQUESTS_KEY,
          JSON.stringify({ request_id: requestId, requested_at: requestedAt }),
        );
        return { queued: true, reason: "queued", requestId };
      } catch (error) {
        // Best effort: clear both the marker and the orphaned queued status so the
        // panel re-enables and another click can retry.
        try {
          await client.del(MARKER_KEY, STATUS_KEY);
        } catch {
          // Nothing else to clean up; withRedis maps the original error.
        }
        throw error;
      }
    });
  } catch {
    return { queued: false, reason: "redis_unavailable", requestId: null };
  }
}

/** Read the status hash, mapping connection failures and malformed data to null. */
export async function readSyncHash(): Promise<Record<string, string> | Map<string, string> | null> {
  return withRedis((client) => client.hGetAll(STATUS_KEY));
}

// Keep the output shape honest at the client boundary too.
export function validateRequestOutput(value: unknown): SyncRequestOutput {
  return syncRequestOutputSchema.parse(value);
}
