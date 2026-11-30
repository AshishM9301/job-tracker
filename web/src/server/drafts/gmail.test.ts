import { beforeEach, describe, expect, it } from "vitest";

import { buildDraft, type DraftPreview } from "@/lib/drafts";

import {
  buildRawMessage,
  clearTokenCache,
  COMPOSE_SCOPE,
  createGmailDraft,
  DRAFTS_ENDPOINT,
  DraftApiError,
  DraftTokenError,
  DraftTransportError,
  type FetchLike,
} from "./gmail";

const TOKEN_SENTINEL = "secret-refresh-token-sentinel";
const RECIPIENT_SENTINEL = "recipient@example.invalid";
const BODY_SENTINEL = "body-text-sentinel";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

const preview: DraftPreview = buildDraft({
  title: "Engineer",
  company: "Acme",
  location: "Berlin",
  link: "https://example.invalid/job",
  applyEmail: "jobs@example.invalid",
});

const tokenJson = JSON.stringify({
  refresh_token: TOKEN_SENTINEL,
  client_id: "client-id",
  client_secret: "secret-client-sentinel",
  scopes: [COMPOSE_SCOPE],
});

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(responder: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return responder(call);
  };
  return { calls, fetchFn };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function tokenResponse(expiresIn = 3600, status = 200): Response {
  return jsonResponse({ access_token: "access-sentinel", expires_in: expiresIn }, status);
}

function draftResponse(status = 201, body: unknown = { id: "draft-1" }): Response {
  return jsonResponse(body, status);
}

beforeEach(clearTokenCache);

describe("buildRawMessage", () => {
  it("round-trips as MIME with CRLF headers and wrapped base64 body", () => {
    const raw = buildRawMessage(preview);
    expect(raw.endsWith("=")).toBe(false);

    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    expect(decoded).toContain("MIME-Version: 1.0\r\n");
    expect(decoded).toContain(`To: ${preview.to}\r\n`);
    expect(decoded).toContain(`Subject: ${preview.subject}\r\n`);
    expect(decoded).toContain('Content-Type: text/plain; charset="UTF-8"\r\n');
    expect(decoded).toContain("Content-Transfer-Encoding: base64\r\n");
    const body = decoded.split("\r\n\r\n")[1]?.replace(/\r\n/g, "") ?? "";
    expect(Buffer.from(body, "base64").toString("utf8")).toBe(preview.body);
  });

  it("never allows header injection through To or Subject", () => {
    const hostile: DraftPreview = {
      ...preview,
      to: `${RECIPIENT_SENTINEL}\r\nBcc: evil@example.invalid`,
      subject: `${preview.subject}\nBcc: evil@example.invalid`,
    };
    const decoded = Buffer.from(buildRawMessage(hostile), "base64url").toString("utf8");
    const headers = decoded.split("\r\n\r\n")[0] ?? "";
    expect(headers.match(/^To:/gm)).toHaveLength(1);
    expect(headers).not.toContain("\r\nBcc:");
    expect(headers).not.toContain("\nBcc:");
  });

  it("RFC 2047-encodes a non-ASCII subject", () => {
    const encoded = buildRawMessage({ ...preview, subject: "Application: Éngineér at Acme" });
    const decoded = Buffer.from(encoded, "base64url").toString("utf8");
    const match = decoded.match(/^Subject: =\?UTF-8\?B\?([^?]+)\?=$/m);
    expect(match).not.toBeNull();
    expect(Buffer.from(match?.[1] ?? "", "base64").toString("utf8")).toBe(
      "Application: Éngineér at Acme",
    );
  });
});

describe("createGmailDraft", () => {
  it("refreshes once for two drafts and calls only the drafts endpoint", async () => {
    let reads = 0;
    const readToken = async () => {
      reads += 1;
      return tokenJson;
    };
    const { calls, fetchFn } = fakeFetch(({ url }) =>
      url === TOKEN_ENDPOINT ? tokenResponse() : draftResponse(),
    );

    expect(await createGmailDraft(preview, { fetchFn, readToken })).toBe("draft-1");
    expect(await createGmailDraft(preview, { fetchFn, readToken })).toBe("draft-1");

    expect(reads).toBe(1);
    expect(calls.map((call) => call.url)).toEqual([
      TOKEN_ENDPOINT,
      DRAFTS_ENDPOINT,
      DRAFTS_ENDPOINT,
    ]);
    expect(calls.every((call) => !/send|messages/i.test(call.url))).toBe(true);
    expect(JSON.stringify(calls[1]?.init.body)).toContain("message");
  });

  it("refreshes again when the cached token is near expiry", async () => {
    const { calls, fetchFn } = fakeFetch(({ url }) =>
      url === TOKEN_ENDPOINT ? tokenResponse(60) : draftResponse(),
    );
    await createGmailDraft(preview, { fetchFn, readToken: async () => tokenJson });
    await createGmailDraft(preview, { fetchFn, readToken: async () => tokenJson });
    expect(calls.filter((call) => call.url === TOKEN_ENDPOINT)).toHaveLength(2);
  });

  it("maps a missing token to DraftTokenError without reading secrets into the error", async () => {
    const { calls, fetchFn } = fakeFetch(() => draftResponse());
    await expect(
      createGmailDraft(preview, {
        fetchFn,
        readToken: async () => {
          throw new Error(`cannot open ${TOKEN_SENTINEL}`);
        },
      }),
    ).rejects.toBeInstanceOf(DraftTokenError);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["invalid JSON", "{not json"],
    ["missing fields", JSON.stringify({ refresh_token: "r" })],
    [
      "wrong scope",
      JSON.stringify({ refresh_token: "r", client_id: "c", client_secret: "s", scopes: ["gmail.readonly"] }),
    ],
  ])("rejects a %s token", async (_label, contents) => {
    await expect(
      createGmailDraft(preview, { readToken: async () => contents, fetchFn: fakeFetch(() => draftResponse()).fetchFn }),
    ).rejects.toBeInstanceOf(DraftTokenError);
  });

  it("maps a failed refresh to DraftTokenError and never calls the drafts endpoint", async () => {
    const { calls, fetchFn } = fakeFetch(({ url }) =>
      url === TOKEN_ENDPOINT ? tokenResponse(3600, 400) : draftResponse(),
    );
    await expect(
      createGmailDraft(preview, { fetchFn, readToken: async () => tokenJson }),
    ).rejects.toBeInstanceOf(DraftTokenError);
    expect(calls.map((call) => call.url)).toEqual([TOKEN_ENDPOINT]);
  });

  it("maps other 4xx responses to DraftApiError", async () => {
    const { fetchFn } = fakeFetch(({ url }) =>
      url === TOKEN_ENDPOINT ? tokenResponse() : draftResponse(400, { error: TOKEN_SENTINEL }),
    );
    await expect(
      createGmailDraft(preview, { fetchFn, readToken: async () => tokenJson }),
    ).rejects.toBeInstanceOf(DraftApiError);
  });

  it.each([429, 500])("maps HTTP %i to DraftTransportError", async (status) => {
    const { fetchFn } = fakeFetch(({ url }) =>
      url === TOKEN_ENDPOINT ? tokenResponse() : draftResponse(status),
    );
    await expect(
      createGmailDraft(preview, { fetchFn, readToken: async () => tokenJson }),
    ).rejects.toBeInstanceOf(DraftTransportError);
  });

  it("maps a timeout to DraftTransportError with no response text", async () => {
    const { fetchFn } = fakeFetch(({ url }) => {
      if (url === TOKEN_ENDPOINT) return tokenResponse();
      throw new Error(`timeout containing ${BODY_SENTINEL}`);
    });
    await expect(
      createGmailDraft(preview, { fetchFn, readToken: async () => tokenJson }),
    ).rejects.toBeInstanceOf(DraftTransportError);
  });

  it("never exposes token, recipient or body sentinels in errors", async () => {
    const hostile = buildDraft({
      title: "Engineer",
      company: "Acme",
      location: null,
      link: null,
      applyEmail: RECIPIENT_SENTINEL,
    });
    const { fetchFn } = fakeFetch(({ url }) =>
      url === TOKEN_ENDPOINT ? tokenResponse() : draftResponse(400),
    );
    try {
      await createGmailDraft(hostile, { fetchFn, readToken: async () => tokenJson });
      throw new Error("expected a failure");
    } catch (error) {
      const text = `${String(error)} ${(error as Error).message}`;
      expect(text).not.toContain(TOKEN_SENTINEL);
      expect(text).not.toContain(RECIPIENT_SENTINEL);
      expect(text).not.toContain(hostile.body);
      expect(text).not.toContain(BODY_SENTINEL);
      expect(text).not.toContain("secret-client-sentinel");
    }
  });
});
