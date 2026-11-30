import { afterEach, describe, expect, it } from "vitest";

import { setSyncClientFactory, type SyncRedis } from "./client";
import { parseSyncStatus, readSyncStatus } from "./status";

import {
  syncRequestOutputSchema,
  syncStatusOutputSchema,
  syncStatusSchema,
} from "../trpc/contracts";

const validHash: Record<string, string> = {
  state: "done",
  requestId: "c0ffee00-0000-4000-8000-000000000001",
  queuedAt: "2026-11-30T10:00:00Z",
  startedAt: "2026-11-30T10:00:01+00:00",
  finishedAt: "2026-11-30T10:00:09.000Z",
  runId: "run-42",
  fetched: "7",
  retried: "2",
  skippedByFilter: "1",
  skippedByLlm: "3",
  llmFailed: "0",
  jobsInserted: "4",
  jobsUpdated: "5",
  lastErrorClass: "",
};

class FakeRedis implements SyncRedis {
  constructor(
    private readonly hash: Record<string, string> | null,
    private readonly fail: boolean = false,
  ) {}

  async connect(): Promise<void> {}

  async set(): Promise<string> {
    return "OK";
  }

  async hSet(): Promise<number> {
    return 1;
  }

  async lPush(): Promise<number> {
    return 1;
  }

  async hGetAll(): Promise<Record<string, string> | null> {
    if (this.fail) throw new Error("connection refused");
    return this.hash;
  }

  async del(): Promise<number> {
    return 1;
  }

  async expire(): Promise<number> {
    return 1;
  }
}

afterEach(() => setSyncClientFactory(null));

describe("parseSyncStatus", () => {
  it("parses a valid hash including offset timestamps and empty class names", () => {
    const parsed = parseSyncStatus(validHash);
    expect(parsed).toEqual({
      state: "done",
      requestId: validHash.requestId,
      queuedAt: validHash.queuedAt,
      startedAt: validHash.startedAt,
      finishedAt: validHash.finishedAt,
      runId: "run-42",
      fetched: 7,
      retried: 2,
      skippedByFilter: 1,
      skippedByLlm: 3,
      llmFailed: 0,
      jobsInserted: 4,
      jobsUpdated: 5,
      lastErrorClass: null,
    });
  });

  it("parses RESP3 Maps and fills missing fields with zeros and nulls", () => {
    const parsed = parseSyncStatus(new Map([["state", "queued"], ["fetched", "1"]]));
    expect(parsed).toMatchObject({ state: "queued", fetched: 1, jobsUpdated: 0 });
    expect(parsed?.startedAt).toBeNull();
  });

  it("rejects unknown states, bad counts, bad timestamps and unknown fields", () => {
    expect(parseSyncStatus(null)).toBeNull();
    expect(parseSyncStatus({ ...validHash, state: "unknown" })).toBeNull();
    expect(parseSyncStatus({ ...validHash, fetched: "abc" })).toBeNull();
    expect(parseSyncStatus({ ...validHash, fetched: "-1" })).toBeNull();
    expect(parseSyncStatus({ ...validHash, queuedAt: "not-a-date" })).toBeNull();
    expect(parseSyncStatus({ ...validHash, body: "secret" })).toBeNull();
    expect(parseSyncStatus({ requestId: "only-id" })).toBeNull();
  });
});

describe("readSyncStatus", () => {
  it("reports available with a parsed status", async () => {
    setSyncClientFactory(() => new FakeRedis(validHash));
    const result = await readSyncStatus();
    expect(result.available).toBe(true);
    expect(result.status?.state).toBe("done");
  });

  it("reports unavailable without a status when Redis fails", async () => {
    setSyncClientFactory(() => new FakeRedis(null, true));
    expect(await readSyncStatus()).toEqual({ available: false, status: null });
  });
});

describe("output schemas", () => {
  it("accepts null timestamps and rejects unknown fields or states", () => {
    const parsed = syncStatusSchema.parse({
      ...parseSyncStatus(validHash),
      startedAt: null,
      finishedAt: null,
    });
    expect(parsed.startedAt).toBeNull();

    expect(
      syncStatusSchema.safeParse({ ...parsed, state: "unknown" }).success,
    ).toBe(false);
    expect(syncStatusSchema.safeParse({ ...parsed, extra: 1 }).success).toBe(false);
    expect(
      syncStatusOutputSchema.safeParse({ available: true, status: parsed, extra: 1 }).success,
    ).toBe(false);
    expect(
      syncRequestOutputSchema.safeParse({
        queued: true,
        reason: "queued",
        requestId: "id",
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      syncRequestOutputSchema.parse({ queued: false, reason: "redis_unavailable", requestId: null }),
    ).toEqual({ queued: false, reason: "redis_unavailable", requestId: null });
  });
});
