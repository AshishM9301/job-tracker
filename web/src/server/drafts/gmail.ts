/**
 * Compose-token refresh and the single Gmail drafts.create call.
 * No module-level network or token read happens at import time. Only class
 * names and fixed messages are used for errors: no token, recipient, subject
 * or body is ever logged or returned.
 */
import { access, readFile } from "node:fs/promises";

import type { DraftPreview } from "@/lib/drafts";

export const COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
export const DRAFTS_ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/drafts";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 10_000;
const EXPIRY_SKEW_MS = 60_000;

export class DraftTokenError extends Error {
  constructor() {
    super("Draft creation is not configured on this machine.");
    this.name = "DraftTokenError";
  }
}

export class DraftTransportError extends Error {
  constructor() {
    super("Gmail is temporarily unavailable. Please try again.");
    this.name = "DraftTransportError";
  }
}

export class DraftApiError extends Error {
  constructor() {
    super("Gmail could not create the draft. Please try again.");
    this.name = "DraftApiError";
  }
}

export type ComposeToken = {
  refresh_token: string;
  client_id: string;
  client_secret: string;
  token_uri: string;
};

export type TokenReader = (path: string) => Promise<string>;
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface GmailDeps {
  fetchFn?: FetchLike;
  readToken?: TokenReader;
  now?: () => number;
  tokenPath?: string;
}

let cachedAccess: { path: string; token: string; expiresAt: number } | null = null;

/** Test hook; production never needs to clear the in-memory access token. */
export function clearTokenCache(): void {
  cachedAccess = null;
}

export function composeTokenPath(): string {
  return process.env.GMAIL_COMPOSE_TOKEN_FILE ?? "/secrets/token.compose.json";
}

/** Existence only: the preview must never read token contents. */
export async function composeTokenExists(): Promise<boolean> {
  try {
    await access(composeTokenPath());
    return true;
  } catch {
    return false;
  }
}

export async function readComposeToken(
  path: string = composeTokenPath(),
  readToken?: TokenReader,
): Promise<ComposeToken> {
  try {
    const raw = await (readToken ?? ((file: string) => readFile(file, "utf8")))(path);
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) throw new DraftTokenError();
    const candidate = parsed as Record<string, unknown>;
    for (const field of ["refresh_token", "client_id", "client_secret"] as const) {
      const value = candidate[field];
      if (typeof value !== "string" || value.length === 0) throw new DraftTokenError();
    }
    if (candidate.scopes !== undefined) {
      if (!Array.isArray(candidate.scopes) || !candidate.scopes.includes(COMPOSE_SCOPE)) {
        throw new DraftTokenError();
      }
    }
    const tokenUri =
      typeof candidate.token_uri === "string" && candidate.token_uri
        ? candidate.token_uri
        : DEFAULT_TOKEN_URI;
    return {
      refresh_token: candidate.refresh_token as string,
      client_id: candidate.client_id as string,
      client_secret: candidate.client_secret as string,
      token_uri: tokenUri,
    };
  } catch {
    // Never surface the path, file contents or parser message.
    throw new DraftTokenError();
  }
}

function doFetch(deps: GmailDeps): FetchLike {
  return deps.fetchFn ?? ((input, init) => fetch(input, init));
}

export async function getAccessToken(deps: GmailDeps = {}): Promise<string> {
  const path = deps.tokenPath ?? composeTokenPath();
  const now = deps.now ?? Date.now;
  if (cachedAccess?.path === path && cachedAccess.expiresAt > now() + EXPIRY_SKEW_MS) {
    return cachedAccess.token;
  }

  const token = await readComposeToken(path, deps.readToken);
  let response: Response;
  try {
    response = await doFetch(deps)(token.token_uri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: token.client_id,
        client_secret: token.client_secret,
        refresh_token: token.refresh_token,
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new DraftTokenError();
  }
  if (response.status !== 200) throw new DraftTokenError();

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new DraftTokenError();
  }
  if (typeof body !== "object" || body === null) throw new DraftTokenError();
  const payload = body as Record<string, unknown>;
  if (typeof payload.access_token !== "string" || payload.access_token.length === 0) {
    throw new DraftTokenError();
  }
  if (
    typeof payload.expires_in !== "number" ||
    !Number.isFinite(payload.expires_in) ||
    payload.expires_in <= 0
  ) {
    throw new DraftTokenError();
  }

  cachedAccess = {
    path,
    token: payload.access_token,
    expiresAt: now() + payload.expires_in * 1000,
  };
  return payload.access_token;
}

/** RFC 2047 for non-ASCII subjects; header values are always single-line. */
function encodedSubject(subject: string): string {
  const safe = subject.replace(/[\r\n]/g, "");
  return /[^\x20-\x7E]/.test(safe)
    ? `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`
    : safe;
}

export function buildRawMessage(preview: DraftPreview): string {
  const to = preview.to.replace(/[\r\n]/g, "");
  const wrappedBody =
    Buffer.from(preview.body, "utf8")
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? "";
  const message = [
    "MIME-Version: 1.0",
    `To: ${to}`,
    `Subject: ${encodedSubject(preview.subject)}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrappedBody,
  ].join("\r\n");
  return Buffer.from(message, "utf8").toString("base64url");
}

export async function createGmailDraft(
  preview: DraftPreview,
  deps: GmailDeps = {},
): Promise<string> {
  const raw = buildRawMessage(preview);
  const token = await getAccessToken(deps);

  let response: Response;
  try {
    response = await doFetch(deps)(DRAFTS_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: { raw } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new DraftTransportError();
  }

  if (response.status === 429 || response.status >= 500) throw new DraftTransportError();
  if (response.status < 200 || response.status >= 300) throw new DraftApiError();

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new DraftApiError();
  }
  if (typeof payload !== "object" || payload === null) throw new DraftApiError();
  const id = (payload as Record<string, unknown>).id;
  if (typeof id !== "string" || id.length === 0) throw new DraftApiError();
  return id;
}
