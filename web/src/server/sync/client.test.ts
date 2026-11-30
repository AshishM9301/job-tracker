import { afterEach, describe, expect, it } from "vitest";

import {
  MARKER_KEY,
  REQUESTS_KEY,
  STATUS_KEY,
  setSyncClientFactory,
  requestSync,
  type SyncRedis,
} from "./client";

const FAILURE_TEXT = "secret-redis-url-with-password";

class FakeRedis implements SyncRedis {
  marker = false;
  failPush = false;
  connectCalls = 0;
  setCalls = 0;
  delCalls = 0;
  statusWrites: Record<string, string>[] = [];
  requests: string[] = [];

  async connect(): Promise<void> {
    this.connectCalls += 1;
  }

  async set(
    key: string,
    _value: string,
    _options: { condition: "NX"; expiration: { type: "EX"; value: number } },
  ): Promise<string | null> {
    this.setCalls += 1;
    expect(key).toBe(MARKER_KEY);
    if (this.marker) return null;
    this.marker = true;
    return "OK";
  }

  async hSet(key: string, values: Record<string, string>): Promise<number> {
    expect(key).toBe(STATUS_KEY);
    this.statusWrites.push({ ...values });
    return 1;
  }

  async lPush(key: string, value: string): Promise<number> {
    expect(key).toBe(REQUESTS_KEY);
    if (this.failPush) throw new Error(FAILURE_TEXT);
    this.requests.push(value);
    return 1;
  }

  async hGetAll(): Promise<Record<string, string>> {
    return {};
  }

  async del(key: string): Promise<number> {
    expect(key).toBe(MARKER_KEY);
    this.delCalls += 1;
    this.marker = false;
    return 1;
  }
}

afterEach(() => setSyncClientFactory(null));

describe("requestSync", () => {
  it("queues exactly one request and reports already_queued on a second call", async () => {
    const fake = new FakeRedis();
    setSyncClientFactory(() => fake);

    const first = await requestSync();
    expect(first.queued).toBe(true);
    expect(first.reason).toBe("queued");
    expect(first.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(fake.requests).toHaveLength(1);
    expect(JSON.parse(fake.requests[0] ?? "")).toEqual({
      request_id: first.requestId,
      requested_at: expect.any(String),
    });
    expect(fake.statusWrites[0]?.state).toBe("queued");

    const second = await requestSync();
    expect(second).toEqual({ queued: false, reason: "already_queued", requestId: null });
    expect(fake.requests).toHaveLength(1);
    expect(fake.setCalls).toBe(2);
    expect(fake.connectCalls).toBe(1);
  });

  it("reports redis_unavailable, cleans the marker and can retry later", async () => {
    const fake = new FakeRedis();
    fake.failPush = true;
    setSyncClientFactory(() => fake);

    const failed = await requestSync();
    expect(failed).toEqual({ queued: false, reason: "redis_unavailable", requestId: null });
    expect(JSON.stringify(failed)).not.toContain(FAILURE_TEXT);
    expect(fake.delCalls).toBe(1);
    expect(fake.marker).toBe(false);

    fake.failPush = false;
    const retry = await requestSync();
    expect(retry.reason).toBe("queued");
    expect(fake.requests).toHaveLength(1);
    expect(fake.connectCalls).toBe(2);
  });

  it("does not throw when connect fails and resets the cached client", async () => {
    let shouldFail = true;
    const fake = new FakeRedis();
    setSyncClientFactory(() => {
      if (shouldFail) throw new Error(FAILURE_TEXT);
      return fake;
    });

    expect(await requestSync()).toEqual({
      queued: false,
      reason: "redis_unavailable",
      requestId: null,
    });
    shouldFail = false;
    expect((await requestSync()).reason).toBe("queued");
  });
});
