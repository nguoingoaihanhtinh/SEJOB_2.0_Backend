import { supabase } from "@/config/supabase";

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

class CompanyStatsRepository {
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
    let query = supabase
      .from("jobs")
      .select("id, title, status, quantity, created_at")
      .eq("company_id", companyId);

    if (jobId !== undefined) {
      query = query.eq("id", jobId);
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as JobStatsRow[];
  }

  async findApplicationsByCompany(
    companyId: number,
    filter: StatsDateFilter,
  ): Promise<ApplicationStatsRow[]> {
    let query = supabase
      .from("applications")
      .select("id, job_id, status, created_at, reviewed_at, updated_at")
      .eq("company_id", companyId);

    if (filter.jobId !== undefined) {
      query = query.eq("job_id", filter.jobId);
    }
    if (filter.fromIso) {
      query = query.gte("created_at", filter.fromIso);
    }
    if (filter.toIso) {
      query = query.lte("created_at", filter.toIso);
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as ApplicationStatsRow[];
  }

  async findInvitationsByCompany(
    companyId: number,
    filter: StatsDateFilter,
  ): Promise<InvitationStatsRow[]> {
    let query = supabase
      .from("job_invitations")
      .select("id, job_id, status, created_at, responded_at")
      .eq("company_id", companyId);

    if (filter.jobId !== undefined) {
      query = query.eq("job_id", filter.jobId);
    }
    if (filter.fromIso) {
      query = query.gte("created_at", filter.fromIso);
    }
    if (filter.toIso) {
      query = query.lte("created_at", filter.toIso);
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as InvitationStatsRow[];
  }
}

export default new CompanyStatsRepository();
