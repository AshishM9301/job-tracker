import { describe, expect, it } from "vitest";

import { buildDraft, DraftInputError, isValidApplyEmail, type DraftJobInput } from "./drafts";

const base: DraftJobInput = {
  title: "Engineer",
  company: "Acme",
  location: "Berlin",
  link: "https://example.invalid/job",
  applyEmail: "jobs@example.invalid",
};

describe("buildDraft", () => {
  it("builds the exact template from the allowed job fields", () => {
    expect(buildDraft(base)).toEqual({
      to: "jobs@example.invalid",
      subject: "Application: Engineer at Acme",
      body: [
        "Hello,",
        "",
        "I would like to apply for the Engineer position at Acme.",
        "Location: Berlin.",
        "Posting: https://example.invalid/job.",
        "",
        "I would welcome the chance to discuss how my experience fits the role.",
        "",
        "Best regards,",
        "[Your name]",
      ].join("\n"),
    });
  });

  it("omits optional location and link lines", () => {
    const preview = buildDraft({ ...base, location: null, link: null });
    expect(preview.body).not.toContain("Location:");
    expect(preview.body).not.toContain("Posting:");
    expect(preview.body).toContain("I would like to apply for the Engineer position at Acme.");
  });

  it("strips CR/LF and control characters from headers and fields", () => {
    const preview = buildDraft({
      title: "Engi\r\nneer",
      company: "Ac\u0000me",
      location: "Ber\u2028lin",
      link: "https://example.invalid/job\n",
      applyEmail: "  jobs@example.invalid\r\n  ",
    });
    expect(preview.to).toBe("jobs@example.invalid");
    expect(preview.subject).toBe("Application: Engineer at Acme");
    expect(preview.body).not.toContain("Bcc:");
    expect(preview.body).toContain("Location: Berlin.");
  });

  it("keeps non-ASCII titles intact", () => {
    const preview = buildDraft({ ...base, title: "Éngineér" });
    expect(preview.subject).toBe("Application: Éngineér at Acme");
    expect(preview.body).toContain("the Éngineér position");
  });

  it("rejects an invalid application email without building a draft", () => {
    for (const applyEmail of ["", "not-an-email", "a@@b.com", "a@b..com", "x".repeat(321)]) {
      expect(() => buildDraft({ ...base, applyEmail })).toThrow(DraftInputError);
      expect(isValidApplyEmail(applyEmail)).toBe(false);
    }
    expect(isValidApplyEmail(null)).toBe(false);
    expect(isValidApplyEmail("jobs@example.invalid")).toBe(true);
  });

  it("rejects an over-long subject instead of truncating it", () => {
    expect(() => buildDraft({ ...base, title: "T".repeat(200) })).toThrow(DraftInputError);
  });

  it("rejects an over-long body", () => {
    expect(() => buildDraft({ ...base, link: `https://example.invalid/${"a".repeat(20_000)}` })).toThrow(
      DraftInputError,
    );
  });

  it("is deterministic", () => {
    expect(buildDraft(base)).toEqual(buildDraft(base));
  });
});
