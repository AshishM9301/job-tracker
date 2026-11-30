import { afterEach, describe, expect, it } from "vitest";

import {
  MARKER_KEY,
  QUEUED_STATUS_TTL_SECONDS,
  REQUESTS_KEY,
  STATUS_KEY,
  setSyncClientFactory,
  requestSync,
  type SyncRedis,
} from "./client";

const FAILURE_TEXT = "secret-redis-url-with-password";

class FakeRedis implements SyncRedis {
  marker = false;
  statusExists = false;
  failPush = false;
  failHSet = false;
  failExpire = false;
  connectCalls = 0;
  setCalls = 0;
  delCalls = 0;
  statusWrites: Record<string, string>[] = [];
  requests: string[] = [];
  calls: string[] = [];
  expires: Array<{ key: string; seconds: number }> = [];
  deletedKeys: string[] = [];

  async connect(): Promise<void> {
    this.connectCalls += 1;
  }

  async set(
    key: string,
    _value: string,
    _options: { condition: "NX"; expiration: { type: "EX"; value: number } },
  ): Promise<string | null> {
    this.setCalls += 1;
    this.calls.push("SET");
    expect(key).toBe(MARKER_KEY);
    if (this.marker) return null;
    this.marker = true;
    return "OK";
  }

  async hSet(key: string, values: Record<string, string>): Promise<number> {
    this.calls.push("HSET");
    expect(key).toBe(STATUS_KEY);
    if (this.failHSet) throw new Error(FAILURE_TEXT);
    this.statusExists = true;
    this.statusWrites.push({ ...values });
    return 1;
  }

  async expire(key: string, seconds: number): Promise<number> {
    this.calls.push("EXPIRE");
    this.expires.push({ key, seconds });
    if (this.failExpire) throw new Error(FAILURE_TEXT);
    return 1;
  }

  async lPush(key: string, value: string): Promise<number> {
    this.calls.push("LPUSH");
    expect(key).toBe(REQUESTS_KEY);
    if (this.failPush) throw new Error(FAILURE_TEXT);
    this.requests.push(value);
    return 1;
  }

  async hGetAll(): Promise<Record<string, string>> {
    return {};
  }

  async del(...keys: string[]): Promise<number> {
    this.calls.push(`DEL:${keys.join(",")}`);
    this.delCalls += 1;
    for (const key of keys) {
      this.deletedKeys.push(key);
      if (key === MARKER_KEY) this.marker = false;
      if (key === STATUS_KEY) this.statusExists = false;
    }
    return keys.length;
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
    expect(fake.statusWrites).toHaveLength(1);
  });

  it("clears the old status before writing queued and sets its TTL", async () => {
    const fake = new FakeRedis();
    fake.statusExists = true;
    setSyncClientFactory(() => fake);

    const result = await requestSync();
    expect(result.reason).toBe("queued");
    expect(fake.calls.slice(0, 5)).toEqual([
      "SET",
      `DEL:${STATUS_KEY}`,
      "HSET",
      "EXPIRE",
      "LPUSH",
    ]);
    expect(fake.statusExists).toBe(true);
    expect(fake.expires).toEqual([{ key: STATUS_KEY, seconds: QUEUED_STATUS_TTL_SECONDS }]);
    expect(QUEUED_STATUS_TTL_SECONDS).toBe(600);
  });

  it("reports redis_unavailable, deletes marker and status, and can retry later", async () => {
    const fake = new FakeRedis();
    fake.failPush = true;
    setSyncClientFactory(() => fake);

    const failed = await requestSync();
    expect(failed).toEqual({ queued: false, reason: "redis_unavailable", requestId: null });
    expect(JSON.stringify(failed)).not.toContain(FAILURE_TEXT);
    expect(fake.delCalls).toBe(2);
    expect(fake.deletedKeys.slice(-2)).toEqual([MARKER_KEY, STATUS_KEY]);
    expect(fake.marker).toBe(false);
    expect(fake.statusExists).toBe(false);

    fake.failPush = false;
    const retry = await requestSync();
    expect(retry.reason).toBe("queued");
    expect(fake.requests).toHaveLength(1);
    expect(fake.connectCalls).toBe(2);
  });

  it("deletes marker and status when the queued hash write fails", async () => {
    const fake = new FakeRedis();
    fake.failHSet = true;
    setSyncClientFactory(() => fake);

    const failed = await requestSync();
    expect(failed).toEqual({ queued: false, reason: "redis_unavailable", requestId: null });
    expect(fake.statusWrites).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
    expect(fake.deletedKeys.slice(-2)).toEqual([MARKER_KEY, STATUS_KEY]);
    expect(fake.marker).toBe(false);
    expect(fake.statusExists).toBe(false);

    fake.failHSet = false;
    expect((await requestSync()).reason).toBe("queued");
  });

  it("cleans marker and status when EXPIRE fails and can retry later", async () => {
    const fake = new FakeRedis();
    fake.failExpire = true;
    setSyncClientFactory(() => fake);

    const failed = await requestSync();
    expect(failed).toEqual({ queued: false, reason: "redis_unavailable", requestId: null });
    expect(JSON.stringify(failed)).not.toContain(FAILURE_TEXT);
    expect(fake.expires).toEqual([{ key: STATUS_KEY, seconds: QUEUED_STATUS_TTL_SECONDS }]);
    expect(fake.requests).toHaveLength(0);
    expect(fake.delCalls).toBe(2);
    expect(fake.deletedKeys.slice(-2)).toEqual([MARKER_KEY, STATUS_KEY]);
    expect(fake.marker).toBe(false);
    expect(fake.statusExists).toBe(false);

    fake.failExpire = false;
    expect((await requestSync()).reason).toBe("queued");
    expect(fake.requests).toHaveLength(1);
  });

  it("does not write status or a request when already queued", async () => {
    const fake = new FakeRedis();
    fake.marker = true;
    setSyncClientFactory(() => fake);

    expect(await requestSync()).toEqual({
      queued: false,
      reason: "already_queued",
      requestId: null,
    });
    expect(fake.statusWrites).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
    expect(fake.expires).toHaveLength(0);
    expect(fake.delCalls).toBe(0);
    expect(fake.calls).toEqual(["SET"]);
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
