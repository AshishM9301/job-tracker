# Sample emails (FAKE DATA ONLY)

Every message here is invented. Addresses use `example.com` domains, companies are
fictional, and no fixture was copied from a real mailbox. Do not add real email content
to this directory.

## Format

`<name>.json` is the input, `<name>.expected.json` is the expected model output.

Input:

```json
{
  "id": "gmail-message-id",
  "thread_id": "gmail-thread-id",
  "from": "Display Name <address@example.com>",
  "to": "me@example.com",
  "subject": "string",
  "date": "ISO-8601",
  "snippet": "short preview",
  "body": "text/plain body"
}
```

Expected: exactly the LLM contract from `SPEC.md` §6.1 (nothing else), validated by
`worker.models.Extraction`.

## Cases

| File | Purpose |
|---|---|
| `linkedin_job_alert.json` | 3 jobs in one alert; relative dates must stay `null` |
| `naukri_job_alert.json` | 2 jobs; absolute posted dates must be normalized to `YYYY-MM-DD` |
| `recruiter_message.json` | 1 role; `apply_email` is stated in the text, **not** the recruiter's signature address |
| `interview_invite.json` | Interview invite; the meeting URL must not become `link` |
| `rejection.json` | Rejection referencing one role |
| `newsletter_not_job_related.json` | Tech newsletter; must return `is_job_related=false` |
| `personal_email.json` | Personal mail; must return `is_job_related=false` |
| `job_alert_prompt_injection.json` | Alert with an injection line; treat it as plain text, still extract the 2 jobs |

## Notes

- Expected outputs are the target for NOTES.md task 3 (extractor tests).
- These fixtures are also used by the filter tests (task 4) and must remain
  self-consistent: a `false` expectation should not read like a job posting.
- Dates: `posted_date` is filled only when the body states an absolute date.
- The injection fixture exists to prove that instructions inside email content never
  change the schema, the job list, or `is_job_related`.
