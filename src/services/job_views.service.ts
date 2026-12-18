import { createHash } from "crypto";
import jobViewsRepository from "@/repositories/job_views.repository";
import { NotFoundError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";
import logger from "@/utils/logger";
import { isMissingSchemaError } from "@/utils/db-errors";

/** A second view by the same viewer within this window is not counted. */
export const VIEW_DEDUP_WINDOW_MS = 30 * 60 * 1000;

/** Staff browsing jobs is not candidate interest, so their views are not counted. */
const NON_COUNTED_ROLES = new Set(["Employer", "Admin", "Manager"]);

const SESSION_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** Salted SHA-256 of the IP: lets us de-duplicate views without storing the IP itself. */
export function hashIp(ip: string, salt: string = process.env.VIEW_HASH_SALT || process.env.JWT_SECRET || "sejobs"): string {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

/** Accepts only a short opaque key; anything else is ignored. */
export function normalizeSessionKey(value: unknown): string | null {
  return typeof value === "string" && SESSION_KEY_PATTERN.test(value) ? value : null;
}

export type RecordViewResult = "counted" | "duplicate" | "ignored";

class JobViewsService {
  async recordView(input: {
    jobId: number;
    userId?: number | undefined;
    role?: string | undefined;
    ip?: string | undefined;
    sessionKey?: unknown;
  }): Promise<RecordViewResult> {
    const job = await jobViewsRepository.findJobStatus(input.jobId);
    if (!job) {
      throw new NotFoundError({ message: MessageUtil.get("JOB_NOT_FOUND") });
    }

    // Only open jobs, and only candidates or anonymous visitors.
    if (job.status !== "Approved" || (input.role && NON_COUNTED_ROLES.has(input.role))) {
      return "ignored";
    }

    const viewer = {
      userId: input.userId ?? null,
      ipHash: input.ip ? hashIp(input.ip) : null,
      sessionKey: normalizeSessionKey(input.sessionKey),
    };

    const since = new Date(Date.now() - VIEW_DEDUP_WINDOW_MS).toISOString();
    try {
      if (await jobViewsRepository.hasRecentView(input.jobId, viewer, since)) {
        return "duplicate";
      }
      await jobViewsRepository.create({
        job_id: input.jobId,
        viewer_user_id: viewer.userId,
        ip_hash: viewer.ipHash,
        session_key: viewer.sessionKey,
      });
    } catch (error: unknown) {
      // Counting a view must never break the job page (also covers job_views missing before migration 011).
      logger.error(isMissingSchemaError(error) ? "job_views table missing; run migration 011_create_job_views.sql" : "Failed to record job view", {
        jobId: input.jobId,
        error: error instanceof Error ? error.message : String(error),
      });
      return "ignored";
    }
    return "counted";
  }
}

export default new JobViewsService();
