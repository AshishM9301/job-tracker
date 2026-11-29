/**
 * RFC 4180 CSV helpers. Pure and unit-tested.
 * Links are exported exactly as stored by the worker; no reconstruction.
 */

export const CSV_HEADER =
  "Title,Company,Location,Link,Source,Status,Posted date,Applied at,Created at";

export interface CsvJobRow {
  title: string;
  company: string;
  location: string | null;
  link: string | null;
  source: string;
  status: string;
  postedDate: string | null;
  appliedAt: string | null;
  createdAt: string | null;
}

/** Quote only when required; always double inner quotes. */
export function escapeCsvField(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function jobsToCsv(rows: readonly CsvJobRow[]): string {
  const lines = [CSV_HEADER];
  for (const row of rows) {
    lines.push(
      [
        row.title,
        row.company,
        row.location,
        row.link,
        row.source,
        row.status,
        row.postedDate,
        row.appliedAt,
        row.createdAt,
      ]
        .map(escapeCsvField)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function csvFilename(date: Date): string {
  return `jobs-${date.toISOString().slice(0, 10)}.csv`;
}
