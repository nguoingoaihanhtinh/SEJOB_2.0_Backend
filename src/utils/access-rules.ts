// Who may read or change which user / student record. Pure functions so they can be unit-tested.

export type Role = "Student" | "Employer" | "Manager" | "Admin" | string | undefined;

const STAFF = new Set(["Admin", "Manager"]);

/**
 * GET /api/users/:id
 * - Admin / Manager: anyone.
 * - Anyone: themselves.
 * - Employer: a student who applied to, or was invited by, the employer's company (`hasCompanyRelation`).
 */
export function canViewUser(input: {
  requesterRole: Role;
  requesterId: number | undefined;
  targetId: number;
  hasCompanyRelation?: boolean;
}): boolean {
  if (STAFF.has(String(input.requesterRole))) return true;
  if (input.requesterId !== undefined && input.requesterId === input.targetId) return true;
  return input.requesterRole === "Employer" && input.hasCompanyRelation === true;
}

/** Fields only staff may change on a user (changing them yourself would be privilege escalation). */
export const STAFF_ONLY_USER_FIELDS = ["role", "is_active"] as const;

/**
 * PUT /api/users/:id
 * Returns null when allowed, else the reason to reject with 403.
 */
export function userUpdateViolation(input: {
  requesterRole: Role;
  requesterId: number | undefined;
  targetId: number;
  fields: string[];
}): "NOT_OWNER" | "FORBIDDEN_FIELD" | null {
  if (STAFF.has(String(input.requesterRole))) return null;
  if (input.requesterId === undefined || input.requesterId !== input.targetId) return "NOT_OWNER";
  if (input.fields.some((f) => (STAFF_ONLY_USER_FIELDS as readonly string[]).includes(f))) return "FORBIDDEN_FIELD";
  return null;
}
