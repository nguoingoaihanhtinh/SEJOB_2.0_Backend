import { OAuth2Client, TokenPayload } from "google-auth-library";
import { SCHOOL_EMAIL_SUFFIX, SCHOOL_GOOGLE_HD } from "@/config/school";
import { ForbiddenError, InternalServerError, UnauthorizedError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";

let client: OAuth2Client | null = null;

const getClientId = (): string => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new InternalServerError({ message: MessageUtil.get("GOOGLE_LOGIN_NOT_CONFIGURED") });
  }
  return clientId;
};

/**
 * Verifies a Google Identity Services ID token (the `credential` the FE receives):
 * signature, expiry, issuer, and that it was issued for our GOOGLE_CLIENT_ID.
 */
export async function verifyGoogleCredential(credential: string): Promise<TokenPayload> {
  const clientId = getClientId();
  client ??= new OAuth2Client(clientId);

  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload) throw new Error("Empty token payload");
    return payload;
  } catch {
    throw new UnauthorizedError({ message: MessageUtil.get("INVALID_GOOGLE_CREDENTIAL") });
  }
}

export interface SchoolAccount {
  email: string;
  firstName: string;
  lastName: string;
  avatar: string | null;
}

/**
 * Accepts only verified accounts of the school Google Workspace:
 * email_verified, an @<domain> email, and hd (hosted domain) equal to the configured domain.
 * hd is set by Google for Workspace accounts only, so a personal Gmail can never pass.
 */
export function assertSchoolAccount(payload: TokenPayload): SchoolAccount {
  const email = (payload.email || "").trim().toLowerCase();
  const hd = (payload.hd || "").trim().toLowerCase();

  if (payload.email_verified !== true) {
    throw new ForbiddenError({ message: MessageUtil.get("GOOGLE_EMAIL_NOT_VERIFIED") });
  }
  if (!email.endsWith(SCHOOL_EMAIL_SUFFIX) || hd !== SCHOOL_GOOGLE_HD) {
    throw new ForbiddenError({ message: MessageUtil.get("GOOGLE_ACCOUNT_DOMAIN_NOT_ALLOWED") });
  }

  const localPart = email.slice(0, -SCHOOL_EMAIL_SUFFIX.length);
  return {
    email,
    firstName: (payload.given_name || payload.name || localPart).trim(),
    lastName: (payload.family_name || "").trim(),
    avatar: payload.picture || null,
  };
}
