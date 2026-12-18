// The Google Workspace domain whose accounts may use the one-click school login.
// Override with GOOGLE_ALLOWED_HD; defaults to the UIT student domain.
export const SCHOOL_GOOGLE_HD = (process.env.GOOGLE_ALLOWED_HD || "gm.uit.edu.vn").trim().toLowerCase();

export const SCHOOL_EMAIL_SUFFIX = `@${SCHOOL_GOOGLE_HD}`;
