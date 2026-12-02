/** Pure helper: the Gmail link for the email that created a job. */
export function sourceEmailUrl(emailId: string | null): string | null {
  return emailId
    ? `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(emailId)}`
    : null;
}
