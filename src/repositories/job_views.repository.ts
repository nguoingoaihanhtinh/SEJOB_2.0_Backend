import { supabase } from "@/config/supabase";
import { Database } from "@/types/database";
import { isMissingSchemaError } from "@/utils/db-errors";
import logger from "@/utils/logger";

export type JobViewInsert = Database["public"]["Tables"]["job_views"]["Insert"];

export interface JobViewRow {
  job_id: number;
  created_at: string;
}

const PAGE_SIZE = 1000;
const MAX_ROWS = 100_000;
const IN_CHUNK = 200;

class JobViewsRepository {
  async findJobStatus(jobId: number): Promise<{ id: number; status: string | null } | null> {
    const { data, error } = await supabase.from("jobs").select("id, status").eq("id", jobId).maybeSingle();
    if (error) throw error;
    return (data as { id: number; status: string | null } | null) ?? null;
  }

  /** True if this viewer (user, IP hash or session key) already has a view of the job since `sinceIso`. */
  async hasRecentView(
    jobId: number,
    viewer: { userId?: number | null; ipHash?: string | null; sessionKey?: string | null },
    sinceIso: string,
  ): Promise<boolean> {
    const conditions: string[] = [];
    if (viewer.userId) conditions.push(`viewer_user_id.eq.${viewer.userId}`);
    if (viewer.ipHash) conditions.push(`ip_hash.eq.${viewer.ipHash}`);
    if (viewer.sessionKey) conditions.push(`session_key.eq.${viewer.sessionKey}`);
    if (conditions.length === 0) return false;

    const { data, error } = await supabase
      .from("job_views")
      .select("id")
      .eq("job_id", jobId)
      .gte("created_at", sinceIso)
      .or(conditions.join(","))
      .limit(1);

    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  async create(input: JobViewInsert): Promise<void> {
    const { error } = await supabase.from("job_views").insert(input);
    if (error) throw error;
  }

  /** Views of the given jobs in the date range (for analytics). */
  async findByJobIds(jobIds: number[], filter: { fromIso?: string | undefined; toIso?: string | undefined }) {
    const rows: JobViewRow[] = [];
    for (let i = 0; i < jobIds.length; i += IN_CHUNK) {
      const chunk = jobIds.slice(i, i + IN_CHUNK);
      for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
        let query = supabase
          .from("job_views")
          .select("job_id, created_at")
          .in("job_id", chunk)
          .order("id", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);
        if (filter.fromIso) query = query.gte("created_at", filter.fromIso);
        if (filter.toIso) query = query.lte("created_at", filter.toIso);

        const { data, error } = await query;
        if (error) {
          // Before migration 011 there is no job_views table: analytics show 0 views instead of failing.
          if (isMissingSchemaError(error)) {
            logger.warn("job_views table missing; run migration 011_create_job_views.sql");
            return [];
          }
          throw error;
        }
        const batch = (data ?? []) as JobViewRow[];
        rows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }
    }
    return rows;
  }
}

export default new JobViewsRepository();
