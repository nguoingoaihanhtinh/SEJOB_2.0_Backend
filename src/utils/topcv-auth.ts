import axios from "axios";
import logger from "@/utils/logger";

export const TOPCV_BROWSER_HEADERS: Readonly<Record<string, string>> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  "Content-Type": "application/json",
  Origin: "https://www.topcv.vn",
  Referer: "https://www.topcv.vn/",
  "Sec-Ch-Ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"Windows"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "cross-site",
};

interface TopCVLoginResponse {
  success?: boolean;
  message?: string;
  data?: {
    access_token?: string;
    expires_in?: number;
  };
}

const AUTH_TIMEOUT_MS = 3000;
const AUTH_FAILURE_COOLDOWN_MS = 60_000;
const TOKEN_EXPIRY_BUFFER_MS = 60_000;

let topcvToken: string | null = null;
let tokenExpiry = 0;
let authCooldownUntil = 0;
let pendingTokenPromise: Promise<string | null> | null = null;

export function invalidateTopCVToken(): void {
  topcvToken = null;
  tokenExpiry = 0;
}

async function fetchNewTopCVToken(): Promise<string | null> {
  const loginUrl = `${process.env.TOPCV_API_URL}/auth/login`;

  try {
    const response = await axios.post<TopCVLoginResponse>(
      loginUrl,
      {
        email: process.env.TOPCV_SCHOOL_EMAIL,
        password: process.env.TOPCV_SCHOOL_PASSWORD,
      },
      {
        timeout: AUTH_TIMEOUT_MS,
        headers: TOPCV_BROWSER_HEADERS,
      },
    );

    const { data } = response;
    if (!data?.success || !data.data?.access_token) {
      authCooldownUntil = Date.now() + AUTH_FAILURE_COOLDOWN_MS;
      logger.warn("TopCV login rejected", {
        message: data?.message || "Unknown error",
        url: loginUrl,
      });
      return null;
    }

    const newToken = data.data.access_token;
    const expiresInMs = data.data.expires_in ? data.data.expires_in * 1000 : 3_600_000;
    topcvToken = newToken;
    tokenExpiry = Date.now() + Math.max(60_000, expiresInMs - TOKEN_EXPIRY_BUFFER_MS);
    authCooldownUntil = 0;
    return newToken;
  } catch (error: unknown) {
    authCooldownUntil = Date.now() + AUTH_FAILURE_COOLDOWN_MS;
    const meta = axios.isAxiosError(error)
      ? {
          message: error.message,
          status: error.response?.status,
          code: error.code,
          url: loginUrl,
        }
      : {
          message: error instanceof Error ? error.message : String(error),
          url: loginUrl,
        };
    logger.warn("TopCV login failed; entering circuit-breaker cooldown", meta);
    return null;
  }
}

export async function getTopCVAccessToken(): Promise<string | null> {
  const now = Date.now();
  if (topcvToken !== null && now < tokenExpiry) {
    return topcvToken;
  }

  if (now < authCooldownUntil) {
    return null;
  }

  if (!pendingTokenPromise) {
    pendingTokenPromise = fetchNewTopCVToken().finally(() => {
      pendingTokenPromise = null;
    });
  }

  return pendingTokenPromise;
}
