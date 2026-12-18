import { supabase } from "@/config/supabase";
import {
  InvitationStatus,
  JobInvitation,
  JobInvitationInsert,
  JobInvitationQueryParams,
  JobInvitationUpdate,
} from "@/types/common";
import { ConflictError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";

export interface JobInvitationWithRelations extends JobInvitation {
  jobs?: {
    id: number;
    title: string | null;
    salary_from: number | null;
    salary_to: number | null;
    salary_text: string | null;
    status: string | null;
    job_deadline: string | null;
  } | null;
  companies?: {
    id: number;
    name: string | null;
    logo: string | null;
    website_url: string | null;
  } | null;
  student?: {
    user_id: number;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    avatar: string | null;
  } | null;
}

const INVITATION_SELECT = `
  *,
  jobs(id, title, salary_from, salary_to, salary_text, status, job_deadline),
  companies(id, name, logo, website_url),
  student:users!student_user_id(user_id, first_name, last_name, email, avatar)
`;

const VALID_INVITATION_STATUSES = new Set<string>(Object.values(InvitationStatus));

function isInvitationStatus(value: string): value is InvitationStatus {
  return VALID_INVITATION_STATUSES.has(value);
}

class JobInvitationsRepository {
  async findAll(params: JobInvitationQueryParams) {
    const page = params.page && params.page > 0 ? params.page : 1;
    const limit = params.limit && params.limit > 0 ? params.limit : 10;
    const hasPagination = page > 0 && limit > 0;

    let query = supabase
      .from("job_invitations")
      .select(INVITATION_SELECT, { count: "exact" });

    if (params.job_id !== undefined) {
      query = query.eq("job_id", params.job_id);
    }
    if (params.company_id !== undefined) {
      query = query.eq("company_id", params.company_id);
    }
    if (params.student_user_id !== undefined) {
      query = query.eq("student_user_id", params.student_user_id);
    }
    if (params.status !== undefined) {
      query = query.eq("status", params.status);
    }

    if (hasPagination) {
      const from = (page - 1) * limit;
      const to = from + limit - 1;
      query = query.range(from, to);
    }

    const order = params.order === "asc" ? "asc" : "desc";
    query = query.order("created_at", { ascending: order === "asc" });

    const { data, error, count } = await query;
    if (error) throw error;

    return {
      data: (data ?? []) as unknown as JobInvitationWithRelations[],
      pagination: {
        page,
        limit,
        total: count ?? 0,
        total_pages: Math.ceil((count ?? 0) / limit),
      },
    };
  }

  async findOne(id: number): Promise<JobInvitationWithRelations | null> {
    const { data, error } = await supabase
      .from("job_invitations")
      .select(INVITATION_SELECT)
      .eq("id", id)
      .maybeSingle();

    if (error) throw error;
    return (data as unknown as JobInvitationWithRelations | null) ?? null;
  }

  async findActiveByJobAndStudent(jobId: number, studentUserId: number): Promise<JobInvitation | null> {
    const { data, error } = await supabase
      .from("job_invitations")
      .select("*")
      .eq("job_id", jobId)
      .eq("student_user_id", studentUserId)
      .in("status", [InvitationStatus.Pending, InvitationStatus.Accepted])
      .maybeSingle();

    if (error) throw error;
    return (data as JobInvitation | null) ?? null;
  }

  /** True if the company ever invited this student (any status). */
  async existsForStudentAndCompany(studentUserId: number, companyId: number): Promise<boolean> {
    const { data, error } = await supabase
      .from("job_invitations")
      .select("id")
      .eq("student_user_id", studentUserId)
      .eq("company_id", companyId)
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  /**
   * Invitations a company created since `sinceIso`, whatever their status now
   * (cancelled ones count too, so invite-then-cancel cannot get around the daily limit).
   */
  async countCreatedByCompanySince(companyId: number, sinceIso: string): Promise<number> {
    const { count, error } = await supabase
      .from("job_invitations")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .gte("created_at", sinceIso);

    if (error) throw error;
    return count ?? 0;
  }

  async findInvitedMapByJob(jobId: number): Promise<Map<number, InvitationStatus>> {
    const PAGE_SIZE = 1000;
    const MAX_ROWS = 50_000;
    const map = new Map<number, InvitationStatus>();

    for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("job_invitations")
        .select("student_user_id, status")
        .eq("job_id", jobId)
        .neq("status", InvitationStatus.Cancelled)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) throw error;
      const batch = data ?? [];
      for (const row of batch) {
        if (!map.has(row.student_user_id) && isInvitationStatus(row.status)) {
          map.set(row.student_user_id, row.status);
        }
      }
      if (batch.length < PAGE_SIZE) break;
    }

    return map;
  }

  async create(payload: JobInvitationInsert): Promise<JobInvitation> {
    const { data, error } = await supabase
      .from("job_invitations")
      .insert(payload)
      .select()
      .single();

    if (error) {
      if (error.code === "23505") {
        throw new ConflictError({ message: MessageUtil.get("INVITATION_ALREADY_EXISTS") });
      }
      throw error;
    }
    return data as JobInvitation;
  }

  async update(id: number, payload: JobInvitationUpdate): Promise<JobInvitation> {
    const { data, error } = await supabase
      .from("job_invitations")
      .update(payload)
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;
    return data as JobInvitation;
  }

  async updateIfPending(id: number, payload: JobInvitationUpdate): Promise<JobInvitation | null> {
    const { data, error } = await supabase
      .from("job_invitations")
      .update(payload)
      .eq("id", id)
      .eq("status", InvitationStatus.Pending)
      .select()
      .maybeSingle();

    if (error) throw error;
    return (data as JobInvitation | null) ?? null;
  }
}

export default new JobInvitationsRepository();
