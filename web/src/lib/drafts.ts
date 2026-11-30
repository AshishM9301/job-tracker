/**
 * Pure, deterministic draft template. The same builder powers both the preview
 * and the Gmail draft, so the client can never supply a subject or body.
 * No dates, ids, notes, email content or random values are used here.
 */

export type DraftJobInput = {
  title: string;
  company: string;
  location: string | null;
  link: string | null;
  applyEmail: string;
};

export type DraftPreview = { to: string; subject: string; body: string };

const MAX_EMAIL_LENGTH = 320;
const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 20_000;
const EMAIL_RE = /^[^\s@,;<>]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
// C0/C1 controls plus the Unicode line/paragraph separators.
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;

export class DraftInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftInputError";
  }
}

/** Keep header values single-line and free of control characters. */
function clean(value: string): string {
  return value.replace(CONTROL_RE, "").trim();
}

export function isValidApplyEmail(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  const email = clean(value);
  return email.length > 0 && email.length <= MAX_EMAIL_LENGTH && EMAIL_RE.test(email);
}

export function buildDraft(job: DraftJobInput): DraftPreview {
  const to = clean(job.applyEmail);
  if (!isValidApplyEmail(to)) {
    throw new DraftInputError("This job has no application email.");
  }

  const title = clean(job.title);
  const company = clean(job.company);
  if (!title || !company) {
    throw new DraftInputError("This job has no application email.");
  }

  const subject = clean(`Application: ${title} at ${company}`);
  if (subject.length > MAX_SUBJECT_LENGTH) {
    throw new DraftInputError("The job title or company is too long for a draft subject.");
  }

  const lines = [
    "Hello,",
    "",
    `I would like to apply for the ${title} position at ${company}.`,
  ];
  if (job.location) {
    const location = clean(job.location);
    if (location) lines.push(`Location: ${location}.`);
  }
  if (job.link) {
    const link = clean(job.link);
    if (link) lines.push(`Posting: ${link}.`);
  }
  lines.push(
    "",
    "I would welcome the chance to discuss how my experience fits the role.",
    "",
    "Best regards,",
    "[Your name]",
  );
  const body = lines.join("\n");
  if (body.length > MAX_BODY_LENGTH) {
    throw new DraftInputError("The job details are too long for a draft body.");
  }

  return { to, subject, body };
}
