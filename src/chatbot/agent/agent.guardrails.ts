export const MAX_INPUT_LENGTH = 1000;
export const MAX_TOOL_ROUNDS = 4;
export const MAX_PARALLEL_TOOLS = 3;
export const TOOL_TIMEOUT_MS = 10_000;
export const RATE_LIMIT_PER_MINUTE = 20;
export const RATE_LIMIT_PER_HOUR = 100;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const rateLimitStore = new Map<string, number[]>();

export interface SanitizedInputResult {
  ok: boolean;
  text: string;
  reason?: string | undefined;
}

/**
 * Strip ASCII control characters (keeping newlines and tabs), collapse excess whitespace
 * at the edges, and enforce length bounds.
 */
export function sanitizeUserInput(raw: string): SanitizedInputResult {
  if (typeof raw !== "string") {
    return { ok: false, text: "", reason: "Invalid message format." };
  }

  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

  if (!cleaned) {
    return { ok: false, text: "", reason: "Message cannot be empty." };
  }

  if (cleaned.length > MAX_INPUT_LENGTH) {
    return {
      ok: false,
      text: "",
      reason: `Please keep your message under ${MAX_INPUT_LENGTH} characters. / Vui lòng giới hạn tin nhắn dưới ${MAX_INPUT_LENGTH} ký tự.`,
    };
  }

  return { ok: true, text: cleaned };
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec?: number | undefined;
}

/**
 * Simple sliding-window in-memory rate limiter keyed by user ID or IP address.
 */
export function checkRateLimit(key: string, nowMs: number = Date.now()): RateLimitResult {
  const existing = rateLimitStore.get(key) ?? [];
  const withinHour = existing.filter((ts) => nowMs - ts < HOUR_MS);
  const withinMinute = withinHour.filter((ts) => nowMs - ts < MINUTE_MS);

  if (withinMinute.length >= RATE_LIMIT_PER_MINUTE) {
    const oldest = withinMinute[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((MINUTE_MS - (nowMs - oldest)) / 1000));
    rateLimitStore.set(key, withinHour);
    return { allowed: false, retryAfterSec };
  }

  if (withinHour.length >= RATE_LIMIT_PER_HOUR) {
    const oldest = withinHour[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((HOUR_MS - (nowMs - oldest)) / 1000));
    rateLimitStore.set(key, withinHour);
    return { allowed: false, retryAfterSec };
  }

  withinHour.push(nowMs);
  rateLimitStore.set(key, withinHour);
  return { allowed: true };
}

export function resetRateLimits(): void {
  rateLimitStore.clear();
}

const DYNAMIC_INTENT_PATTERNS: RegExp[] = [
  // Vietnamese & English job/company lookup
  /\b(tìm|tim|lọc|loc|liệt kê|liet ke|danh sách|danh sach|gợi ý|goi y|đề xuất|de xuat)\b/i,
  /\b(recommend|suggest|find me|search for|list jobs|show me|compare|analyze|analyse)\b/i,
  // Personal / contextual data references
  /\b(của tôi|cua toi|của mình|cua minh|my\s+applications?|my\s+cv|my\s+profile|my\s+jobs?|my\s+applicants?|my\s+company)\b/i,
  /\b(job\s+này|job\s+nay|vị\s+trí\s+này|vi\s+tri\s+nay|công\s+việc\s+này|cong\s+viec\s+nay|this\s+job|this\s+position)\b/i,
  /\b(ứng\s+viên|ung\s+vien|đơn\s+ứng\s+tuyển|don\s+ung\s+tuyen|hồ\s+sơ|ho\s+so|applicants?|candidates?)\b/i,
  // CV scoring & comparison & analytics
  /\b(chấm\s+điểm|cham\s+diem|phân\s+tích|phan\s+tich|đối\s+chiếu|doi\s+chieu|so\s+sánh|so\s+sanh|thống\s+kê|thong\s+ke|báo\s+cáo|bao\s+cao)\b/i,
  /\b(cv\s+score|match\s+score|skill\s+gap|analytics|funnel|stats?|metrics?|conversion|time\s+to\s+hire)\b/i,
  // Salary/location specific searches
  /\b(lương\s*(trên|từ|>|>=|dưới|<)|salary\s*(above|over|min|>)|thực\s+tập\s+\w+|intern\s+\w+)\b/i,
  /\b(job\s*#?\d+|đơn\s*#?\d+|application\s*#?\d+|id\s*[:#]?\s*\d+)\b/i,
];

/**
 * Returns true when the user message likely requires live DB/Elasticsearch/tool data
 * rather than a static FAQ fast-path response.
 */
export function isDynamicDataIntent(message: string): boolean {
  const normalized = message.trim();
  if (!normalized) return false;
  return DYNAMIC_INTENT_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Wrap a promise with a hard timeout, always clearing the timer to prevent leaked handles.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Tool "${label}" timed out after ${ms}ms`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Mask obviously sensitive fields (passwords, tokens, hashes) if accidentally present in text.
 */
export function redactSensitiveText(text: string): string {
  return text
    .replace(/(bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED]")
    .replace(/(password|token|secret|api[_-]?key)\s*[:=]\s*["']?[^\s"',}]+["']?/gi, "$1=[REDACTED]");
}
