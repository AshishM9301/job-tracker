/** Blank notes are stored as SQL NULL; non-blank text is preserved verbatim. */
export function normalizeNotes(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value.trim().length === 0 ? null : value;
}
