import { supabase } from "@/config/supabase";
import { StatusHistoryRow } from "@/services/stats/recruitment-metrics";

export interface CompanySummaryRow {
  id: number;
  name: string | null;
  user_id: number | null;
}

export interface JobStatsRow {
  id: number;
  title: string | null;
  status: string | null;
  quantity: number | null;
  job_deadline: string | null;
  created_at: string | null;
}

export interface ApplicationStatsRow {
  id: number;
  job_id: number;
  status: string | null;
  created_at: string | null;
  reviewed_at: string | null;
  updated_at: string | null;
}

export interface InvitationStatsRow {
  id: number;
  job_id: number;
  status: string;
  created_at: string | null;
  responded_at: string | null;
}

export interface StatsDateFilter {
  fromIso?: string | undefined;
  toIso?: string | undefined;
  jobId?: number | undefined;
}

const PAGE_SIZE = 1000;
const MAX_ROWS = 50_000;

class CompanyStatsRepository {
  private async fetchAllPages<T>(
    buildQuery: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  ): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
      const { data, error } = await buildQuery(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;

      const batch = (data ?? []) as T[];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) {
        break;
      }
    }
    return rows;
  }

  async findCompanyById(companyId: number): Promise<CompanySummaryRow | null> {
    const { data, error } = await supabase
      .from("companies")
      .select("id, name, user_id")
      .eq("id", companyId)
      .maybeSingle();

    if (error) throw error;
    return (data as CompanySummaryRow | null) ?? null;
  }

  async findJobsByCompany(companyId: number, jobId?: number): Promise<JobStatsRow[]> {
    return this.fetchAllPages<JobStatsRow>((from, to) => {
      let query = supabase
        .from("jobs")
        .select("id, title, status, quantity, job_deadline, created_at")
        .eq("company_id", companyId)
        .order("id", { ascending: true })
        .range(from, to);

      if (jobId !== undefined) {
        query = query.eq("id", jobId);
      }
      return query;
    });
  }

  async findApplicationsByCompany(
    companyId: number,
    filter: StatsDateFilter,
  ): Promise<ApplicationStatsRow[]> {
    return this.fetchAllPages<ApplicationStatsRow>((from, to) => {
      let query = supabase
        .from("applications")
        .select("id, job_id, status, created_at, reviewed_at, updated_at")
        .eq("company_id", companyId)
        .order("id", { ascending: true })
        .range(from, to);

      if (filter.jobId !== undefined) {
        query = query.eq("job_id", filter.jobId);
      }
      if (filter.fromIso) {
        query = query.gte("created_at", filter.fromIso);
      }
      if (filter.toIso) {
        query = query.lte("created_at", filter.toIso);
      }
      return query;
    });
  }

  /** Status change history (application_status_details rows) of the given applications. */
  async findStatusHistory(applicationIds: number[]): Promise<StatusHistoryRow[]> {
    const rows: StatusHistoryRow[] = [];
    const CHUNK = 200;
    for (let i = 0; i < applicationIds.length; i += CHUNK) {
      const chunk = applicationIds.slice(i, i + CHUNK);
      const batch = await this.fetchAllPages<StatusHistoryRow>((from, to) =>
        supabase
          .from("application_status_details")
          .select("application_id, status, created_at")
          .in("application_id", chunk)
          .order("id", { ascending: true })
          .range(from, to),
      );
      rows.push(...batch);
    }
    return rows;
  }

  async findInvitationsByCompany(
    companyId: number,
    filter: StatsDateFilter,
  ): Promise<InvitationStatsRow[]> {
    return this.fetchAllPages<InvitationStatsRow>((from, to) => {
      let query = supabase
        .from("job_invitations")
        .select("id, job_id, status, created_at, responded_at")
        .eq("company_id", companyId)
        .order("id", { ascending: true })
        .range(from, to);

      if (filter.jobId !== undefined) {
        query = query.eq("job_id", filter.jobId);
      }
      if (filter.fromIso) {
        query = query.gte("created_at", filter.fromIso);
      }
      if (filter.toIso) {
        query = query.lte("created_at", filter.toIso);
      }
      return query;
    });
  }
}

export default new CompanyStatsRepository();
