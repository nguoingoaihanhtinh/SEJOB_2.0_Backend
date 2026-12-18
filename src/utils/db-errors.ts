// Postgres / PostgREST codes for "this column or table does not exist (yet)".
const MISSING_SCHEMA_CODES = new Set(["42703", "42P01", "PGRST204", "PGRST205"]);

/**
 * True when a Supabase error means a migration has not been applied yet (missing column or table).
 * Read paths use it to degrade gracefully instead of failing, e.g. login before migration 010.
 */
export function isMissingSchemaError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && MISSING_SCHEMA_CODES.has(code);
}
