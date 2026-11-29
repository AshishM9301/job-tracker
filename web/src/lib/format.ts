/**
 * Deterministic UTC formatters. Both render from UTC parts so the output does
 * not depend on the host locale or on ICU's punctuation choices.
 */

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function partsFor(formatter: Intl.DateTimeFormat, iso: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(iso))) {
    result[part.type] = part.value;
  }
  return result;
}

export function formatDateTimeUtc(iso: string): string {
  const parts = partsFor(dateTimeFormatter, iso);
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second} UTC`;
}

/** Dates from Postgres arrive as YYYY-MM-DD and are displayed unchanged. */
export function formatDateOnly(value: string): string {
  return value;
}

/** The "added" column is a timestamp; show its UTC calendar day only. */
export function formatDayUtc(iso: string): string {
  const parts = partsFor(dateFormatter, iso);
  return `${parts.day}/${parts.month}/${parts.year}`;
}
