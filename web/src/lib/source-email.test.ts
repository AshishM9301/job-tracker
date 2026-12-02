import { describe, expect, it } from "vitest";

import { sourceEmailUrl } from "./source-email";

describe("sourceEmailUrl", () => {
  it("returns null without an email id", () => {
    expect(sourceEmailUrl(null)).toBeNull();
  });

  it("uses the fixed Gmail host for a normal id", () => {
    expect(sourceEmailUrl("1a2b3c")).toBe("https://mail.google.com/mail/u/0/#all/1a2b3c");
  });

  it("percent-encodes slashes and spaces in an id", () => {
    expect(sourceEmailUrl("a/b c")).toBe("https://mail.google.com/mail/u/0/#all/a%2Fb%20c");
  });
});
