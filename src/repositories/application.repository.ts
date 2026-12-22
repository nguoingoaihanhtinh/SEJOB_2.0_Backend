import { supabase } from "@/config/supabase";
import { Application, ApplicationInsert, ApplicationQueryAllParams, ApplicationQueryParams, ApplicationStatusUpdate } from "@/types/common";
import convert from "@/utils/convert";
import _ from "lodash";

const ApplicationRepository = {
  async findAll(params: ApplicationQueryAllParams) {
    const page = _.get(params, "page", 1);
    const limit = _.get(params, "limit", 10);
    const hasPagination = page > 0 && limit > 0;

    const { data, error } = await supabase.rpc("search_application", {
      q_ids: convert.normalizeArray(_.get(params, "ids")),
      q_statuses: convert.normalizeArray(_.get(params, "statuses")),
      q_user_id: _.get(params, "user_id") || null,
      q_company_id: _.get(params, "company_id") || null,
      q_job_id: _.get(params, "job_id") || null,
      q_sort_by: "created_at",
      q_sort_dir: "desc",
      q_page: page,
      q_limit: limit,
    });

    if (error) throw error;
    const total = data?.[0]?.total || 0;

    return {
      data: data as Application[],
      pagination: hasPagination && {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    };
  },

  async findOne(params: ApplicationQueryParams): Promise<Application | null> {
    const { data, error } = await supabase.rpc("get_application", {
      q_id: _.get(params, "id") || null,
      q_user_id: _.get(params, "user_id") || null,
      q_company_id: _.get(params, "company_id") || null,
      q_job_id: _.get(params, "job_id") || null,
    });

    if (error) throw error;
    const application = data?.[0] ?? null;
    
    if (!application) return null;

    const { data: statusDetails, error: statusError } = await supabase
      .from("application_status_details")
      .select("*")
      .eq("application_id", application.id)
      .order("created_at", { ascending: false })
      .limit(1);

    if (statusError) throw statusError;

    return {
      ...application,
      status_details: statusDetails?.[0] || null
    };
  },

  async create(payload: ApplicationInsert): Promise<Application> {
    const { data, error } = await supabase.from("applications").insert(payload).select().single();
    if (error) throw error;
    return data as Application;
  },

  async updateStatus(id: number, payload: ApplicationStatusUpdate): Promise<Application> {
    const { data, error } = await supabase.from("applications").update(payload).eq("id", id).select().single();
    if (error) throw error;
    return data as Application;
  },

  async delete(id: number): Promise<void> {
    const { error } = await supabase.from("applications").delete().eq("id", id);
    if (error) throw error;
  },

  /** True if the user has applied to any job of the company. */
  async existsForUserAndCompany(userId: number, companyId: number): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .select("id")
      .eq("user_id", userId)
      .eq("company_id", companyId)
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  },

  /**
   * Ids of the company's applications matching a keyword (applicant name, email or phone) and/or a tag.
   * Used to pre-filter the search_application RPC through q_ids.
   */
  async findIdsForCompany(input: {
    companyId: number;
    keyword?: string | undefined;
    tag?: string | undefined;
    jobId?: number | null | undefined;
    max?: number;
  }): Promise<number[]> {
    let query = supabase.from("applications").select("id").eq("company_id", input.companyId);
    if (input.jobId) query = query.eq("job_id", input.jobId);
    if (input.keyword) {
      const pattern = `%${input.keyword}%`;
      query = query.or(`full_name.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern}`);
    }
    if (input.tag) query = query.contains("tags", [input.tag]);

    const { data, error } = await query.order("id", { ascending: false }).limit(input.max ?? 1000);
    if (error) throw error;
    return (data ?? []).map((row: { id: number }) => row.id);
  },

  /** id + status of the given applications that belong to the company (others are simply not returned). */
  async findStatusesForCompany(
    applicationIds: number[],
    companyId: number,
  ): Promise<{ id: number; status: string | null }[]> {
    if (applicationIds.length === 0) return [];
    const { data, error } = await supabase
      .from("applications")
      .select("id, status")
      .in("id", applicationIds)
      .eq("company_id", companyId);
    if (error) throw error;
    return (data ?? []) as { id: number; status: string | null }[];
  },

  async findApplicantUserIdsByJobId(jobId: number): Promise<Set<number>> {
    const PAGE_SIZE = 1000;
    const MAX_ROWS = 50_000;
    const userIds = new Set<number>();

    for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("applications")
        .select("user_id")
        .eq("job_id", jobId)
        .order("id", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) throw error;
      const batch = data ?? [];
      for (const row of batch) {
        userIds.add(row.user_id);
      }
      if (batch.length < PAGE_SIZE) break;
    }

    return userIds;
  },
};

export default ApplicationRepository;
