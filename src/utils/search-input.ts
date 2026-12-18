// Inputs that end up inside PostgREST filters (e.g. `.or("full_name.ilike.%x%,...")`) must not carry
// characters that have meaning there, or a caller could inject extra filter conditions.
const FILTER_SYNTAX_CHARS = /[,()*%\\:"'`;]/g;

/** Free-text search: trimmed, filter syntax removed, max 100 chars. Empty string means "no search". */
export function normalizeSearchKeyword(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(FILTER_SYNTAX_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

export const MAX_TAGS_PER_APPLICATION = 10;
export const MAX_TAG_LENGTH = 30;

/** One tag: lower-case, single spaces, filter syntax removed, max 30 chars. Empty string if nothing is left. */
export function normalizeTag(value: unknown): string {
  return normalizeSearchKeyword(value).toLowerCase().slice(0, MAX_TAG_LENGTH).trim();
}

/** Tags for one application: normalised, de-duplicated, empty ones dropped, at most 10. */
export function normalizeTags(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const tags: string[] = [];
  for (const value of values) {
    const tag = normalizeTag(value);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length === MAX_TAGS_PER_APPLICATION) break;
  }
  return tags;
}
