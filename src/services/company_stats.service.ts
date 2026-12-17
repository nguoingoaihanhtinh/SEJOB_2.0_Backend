import { AdvancedStatsQueryDTO, StatsGroupBy, StatsPreset } from "@/dtos/company/AdvancedStats.dto";
import companyStatsRepository, {
  ApplicationStatsRow,
  CompanySummaryRow,
  InvitationStatsRow,
  JobStatsRow,
} from "@/repositories/company_stats.repository";
import { ApplicationStatus, InvitationStatus } from "@/types/common";
import { Database } from "@/types/database";
import { ForbiddenError, NotFoundError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";
import jobViewsRepository, { JobViewRow } from "@/repositories/job_views.repository";
import {
  CumulativeFunnelItem,
  averageTimeToHireHours as computeAverageTimeToHireHours,
  buildCumulativeFunnel,
  groupHistoryByApplication,
  ratePercent,
} from "@/services/stats/recruitment-metrics";

type JobStatusEnum = Database["public"]["Enums"]["jobstatus"];
const APPROVED_JOB_STATUS: JobStatusEnum = "Approved";

interface ResolvedDateRange {
  preset: StatsPreset | "custom";
  groupBy: StatsGroupBy;
  fromIso?: string | undefined;
  toIso?: string | undefined;
  prevFromIso?: string | undefined;
  prevToIso?: string | undefined;
}

export interface FunnelStageItem {
  status: ApplicationStatus;
  count: number;
  percentage: number;
}

export interface TimelineBucketItem {
  period: string;
  views: number;
  applications: number;
  hired: number;
  invitations: number;
}

export interface JobPerformanceItem {
  jobId: number;
  title: string;
  status: string;
  quantity: number | null;
  viewsCount: number;
  /** applicationsCount / viewsCount in %, null when the job has no recorded views. */
  viewToApplyRate: number | null;
  applicationsCount: number;
  shortlistedCount: number;
  interviewCount: number;
  hiredOrOfferedCount: number;
  conversionRate: number;
  invitationsSent: number;
  invitationsAccepted: number;
}

export interface AdvancedCompanyStatsResponse {
  company: {
    id: number;
    name: string | null;
  };
  filters: {
    preset: string;
    groupBy: StatsGroupBy;
    from: string | null;
    to: string | null;
    jobId: number | null;
  };
  overview: {
    totalJobs: number;
    activeJobs: number;
    viewsCount: number;
    /** totalApplications / viewsCount in %, null when there are no recorded views. */
    viewToApplyRate: number | null;
    totalApplications: number;
    hiredOrOfferedCount: number;
    conversionRate: number;
    averageReviewHours: number | null;
    /** From applying to the first Offered/Hired change in the status history. */
    averageTimeToHireHours: number | null;
    growth: {
      viewsPercent: number | null;
      applicationsPercent: number | null;
      hiredPercent: number | null;
      invitationsPercent: number | null;
    };
  };
  /** Cumulative: applications that ever reached each stage (from the status history). */
  funnel: CumulativeFunnelItem[];
  /** Snapshot: applications currently in each status (the previous meaning of `funnel`). */
  statusBreakdown: FunnelStageItem[];
  invitations: {
    totalSent: number;
    pending: number;
    accepted: number;
    declined: number;
    cancelled: number;
    acceptanceRate: number;
  };
  timeline: TimelineBucketItem[];
  jobPerformance: JobPerformanceItem[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;

const FUNNEL_ORDER: ApplicationStatus[] = [
  ApplicationStatus.Applied,
  ApplicationStatus.Viewed,
  ApplicationStatus.Shortlisted,
  ApplicationStatus.InterviewScheduled,
  ApplicationStatus.Offered,
  ApplicationStatus.Hired,
  ApplicationStatus.Rejected,
  ApplicationStatus.Cancelled,
];

function roundToTwo(value: number): number {
  return Number(value.toFixed(2));
}

function calculateGrowthPercent(current: number, previous: number): number | null {
  if (previous === 0 && current === 0) return 0;
  if (previous === 0) return null;
  return roundToTwo(((current - previous) / previous) * 100);
}

function isHiredOrOffered(status: string | null): boolean {
  return status === ApplicationStatus.Hired || status === ApplicationStatus.Offered;
}

function isJobActive(job: JobStatsRow, nowMs: number): boolean {
  if (job.status !== APPROVED_JOB_STATUS) return false;
  if (!job.job_deadline) return true;
  const deadlineMs = Date.parse(job.job_deadline);
  return Number.isNaN(deadlineMs) || deadlineMs >= nowMs;
}

function resolveDateRange(query: AdvancedStatsQueryDTO): ResolvedDateRange {
  if (query.from || query.to) {
    const toDate = query.to ? new Date(`${query.to}T23:59:59.999Z`) : new Date();
    const fromDate = query.from
      ? new Date(`${query.from}T00:00:00.000Z`)
      : new Date(toDate.getTime() - 30 * MS_PER_DAY);
    const spanMs = Math.max(toDate.getTime() - fromDate.getTime(), MS_PER_DAY);
    const prevTo = new Date(fromDate.getTime() - 1);
    const prevFrom = new Date(prevTo.getTime() - spanMs);

    return {
      preset: "custom",
      groupBy: query.group_by ?? (spanMs > 90 * MS_PER_DAY ? "month" : "day"),
      fromIso: fromDate.toISOString(),
      toIso: toDate.toISOString(),
      prevFromIso: prevFrom.toISOString(),
      prevToIso: prevTo.toISOString(),
    };
  }

  const preset = query.preset ?? "30d";
  if (preset === "all") {
    return {
      preset: "all",
      groupBy: query.group_by ?? "month",
    };
  }

  const daysMap: Record<Exclude<StatsPreset, "all">, number> = {
    "7d": 7,
    "30d": 30,
    "90d": 90,
    "1y": 365,
  };
  const days = daysMap[preset];
  const now = new Date();
  const fromDate = new Date(now.getTime() - days * MS_PER_DAY);
  const prevTo = new Date(fromDate.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - days * MS_PER_DAY);

  return {
    preset,
    groupBy: query.group_by ?? (days >= 90 ? "month" : "day"),
    fromIso: fromDate.toISOString(),
    toIso: now.toISOString(),
    prevFromIso: prevFrom.toISOString(),
    prevToIso: prevTo.toISOString(),
  };
}

function getBucketKey(dateIso: string, groupBy: StatsGroupBy): string {
  const date = new Date(dateIso);
  if (Number.isNaN(date.getTime())) return "unknown";

  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  if (groupBy === "month") {
    return `${year}-${month}`;
  }
  if (groupBy === "week") {
    const temp = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate()));
    const dayNum = temp.getUTCDay() || 7;
    temp.setUTCDate(temp.getUTCDate() - dayNum + 1);
    const wy = temp.getUTCFullYear();
    const wm = String(temp.getUTCMonth() + 1).padStart(2, "0");
    const wd = String(temp.getUTCDate()).padStart(2, "0");
    return `${wy}-${wm}-${wd}`;
  }
  return `${year}-${month}-${day}`;
}

const CSV_FORMULA_PREFIX_REGEX = /^[\s]*[=+\-@\t\r]/;

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = CSV_FORMULA_PREFIX_REGEX.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

interface StatsRequester {
  userId?: number | undefined;
  role?: string | undefined;
}

class CompanyStatsService {
  private async authorizeAndGetCompany(
    companyId: number,
    requester?: StatsRequester,
  ): Promise<CompanySummaryRow> {
    const company = await companyStatsRepository.findCompanyById(companyId);
    if (!company) {
      throw new NotFoundError({ message: MessageUtil.get("COMPANY_NOT_FOUND") });
    }

    const role = requester?.role;
    const isAdminOrManager = role === "Admin" || role === "Manager";
    const isOwnerEmployer =
      role === "Employer" &&
      requester?.userId !== undefined &&
      company.user_id === requester.userId;

    if (!isAdminOrManager && !isOwnerEmployer) {
      throw new ForbiddenError({ message: MessageUtil.get("FORBIDDEN_INSUFFICIENT_PERMISSIONS") });
    }

    return company;
  }

  async getAdvancedStats(
    companyId: number,
    query: AdvancedStatsQueryDTO,
    requester?: StatsRequester,
  ): Promise<AdvancedCompanyStatsResponse> {
    const company = await this.authorizeAndGetCompany(companyId, requester);

    const range = resolveDateRange(query);
    const currentFilter = {
      fromIso: range.fromIso,
      toIso: range.toIso,
      jobId: query.job_id,
    };

    const [jobs, applications, invitations] = await Promise.all([
      companyStatsRepository.findJobsByCompany(companyId, query.job_id),
      companyStatsRepository.findApplicationsByCompany(companyId, currentFilter),
      companyStatsRepository.findInvitationsByCompany(companyId, currentFilter),
    ]);

    const jobIds = jobs.map((j) => j.id);
    const [views, statusHistory] = await Promise.all([
      jobIds.length ? jobViewsRepository.findByJobIds(jobIds, currentFilter) : Promise.resolve([] as JobViewRow[]),
      applications.length
        ? companyStatsRepository.findStatusHistory(applications.map((a) => a.id))
        : Promise.resolve([]),
    ]);
    const historyByApp = groupHistoryByApplication(statusHistory);

    let prevApplications: ApplicationStatsRow[] = [];
    let prevInvitations: InvitationStatsRow[] = [];
    let prevViews: JobViewRow[] = [];
    if (range.prevFromIso && range.prevToIso) {
      const prevFilter = {
        fromIso: range.prevFromIso,
        toIso: range.prevToIso,
        jobId: query.job_id,
      };
      [prevApplications, prevInvitations, prevViews] = await Promise.all([
        companyStatsRepository.findApplicationsByCompany(companyId, prevFilter),
        companyStatsRepository.findInvitationsByCompany(companyId, prevFilter),
        jobIds.length ? jobViewsRepository.findByJobIds(jobIds, prevFilter) : Promise.resolve([] as JobViewRow[]),
      ]);
    }

    const totalApplications = applications.length;
    const hiredOrOfferedCount = applications.filter((a) => isHiredOrOffered(a.status)).length;
    const conversionRate =
      totalApplications > 0 ? roundToTwo((hiredOrOfferedCount / totalApplications) * 100) : 0;

    // Average review hours (from reviewed_at)
    const reviewDurations: number[] = [];
    for (const app of applications) {
      if (!app.created_at || !app.reviewed_at) continue;
      const createdMs = new Date(app.created_at).getTime();
      const reviewedMs = new Date(app.reviewed_at).getTime();
      if (!Number.isNaN(createdMs) && !Number.isNaN(reviewedMs) && reviewedMs >= createdMs) {
        reviewDurations.push((reviewedMs - createdMs) / MS_PER_HOUR);
      }
    }

    const averageReviewHours = reviewDurations.length
      ? roundToTwo(reviewDurations.reduce((sum, v) => sum + v, 0) / reviewDurations.length)
      : null;
    // From the first Offered/Hired change in the status history, not applications.updated_at
    // (which moves on any later edit).
    const averageTimeToHireHours = computeAverageTimeToHireHours(applications, historyByApp);

    // Growth vs previous period
    const hasComparison = Boolean(range.prevFromIso && range.prevToIso);
    const prevHiredCount = prevApplications.filter((a) => isHiredOrOffered(a.status)).length;

    // Cumulative funnel: applications that ever reached each stage
    const funnel = buildCumulativeFunnel(applications, historyByApp);

    // Snapshot: applications currently in each status
    const statusCountMap = new Map<string, number>();
    for (const app of applications) {
      const st = app.status ?? ApplicationStatus.Applied;
      statusCountMap.set(st, (statusCountMap.get(st) ?? 0) + 1);
    }
    const statusBreakdown: FunnelStageItem[] = FUNNEL_ORDER.map((status) => {
      const count = statusCountMap.get(status) ?? 0;
      return {
        status,
        count,
        percentage: totalApplications > 0 ? roundToTwo((count / totalApplications) * 100) : 0,
      };
    });

    // Invitation metrics
    const invPending = invitations.filter((i) => i.status === InvitationStatus.Pending).length;
    const invAccepted = invitations.filter((i) => i.status === InvitationStatus.Accepted).length;
    const invDeclined = invitations.filter((i) => i.status === InvitationStatus.Declined).length;
    const invCancelled = invitations.filter((i) => i.status === InvitationStatus.Cancelled).length;
    const totalInvitations = invitations.length;
    const acceptanceRate =
      totalInvitations > 0 ? roundToTwo((invAccepted / totalInvitations) * 100) : 0;

    // Timeline aggregation
    const timelineMap = new Map<string, TimelineBucketItem>();
    const ensureBucket = (period: string): TimelineBucketItem => {
      const existing = timelineMap.get(period);
      if (existing) return existing;
      const created: TimelineBucketItem = { period, views: 0, applications: 0, hired: 0, invitations: 0 };
      timelineMap.set(period, created);
      return created;
    };

    for (const view of views) {
      if (!view.created_at) continue;
      ensureBucket(getBucketKey(view.created_at, range.groupBy)).views += 1;
    }

    for (const app of applications) {
      if (!app.created_at) continue;
      const bucket = ensureBucket(getBucketKey(app.created_at, range.groupBy));
      bucket.applications += 1;
      if (isHiredOrOffered(app.status)) {
        bucket.hired += 1;
      }
    }
    for (const inv of invitations) {
      if (!inv.created_at) continue;
      const bucket = ensureBucket(getBucketKey(inv.created_at, range.groupBy));
      bucket.invitations += 1;
    }

    const timeline = Array.from(timelineMap.values()).sort((a, b) =>
      a.period.localeCompare(b.period),
    );

    // Per-job performance
    const jobPerformance = this.buildJobPerformance(jobs, applications, invitations, views);

    return {
      company: {
        id: company.id,
        name: company.name,
      },
      filters: {
        preset: range.preset,
        groupBy: range.groupBy,
        from: range.fromIso ?? null,
        to: range.toIso ?? null,
        jobId: query.job_id ?? null,
      },
      overview: {
        totalJobs: jobs.length,
        activeJobs: jobs.filter((j) => isJobActive(j, Date.now())).length,
        viewsCount: views.length,
        viewToApplyRate: ratePercent(totalApplications, views.length),
        totalApplications,
        hiredOrOfferedCount,
        conversionRate,
        averageReviewHours,
        averageTimeToHireHours,
        growth: {
          viewsPercent: hasComparison ? calculateGrowthPercent(views.length, prevViews.length) : null,
          applicationsPercent: hasComparison
            ? calculateGrowthPercent(totalApplications, prevApplications.length)
            : null,
          hiredPercent: hasComparison
            ? calculateGrowthPercent(hiredOrOfferedCount, prevHiredCount)
            : null,
          invitationsPercent: hasComparison
            ? calculateGrowthPercent(totalInvitations, prevInvitations.length)
            : null,
        },
      },
      funnel,
      statusBreakdown,
      invitations: {
        totalSent: totalInvitations,
        pending: invPending,
        accepted: invAccepted,
        declined: invDeclined,
        cancelled: invCancelled,
        acceptanceRate,
      },
      timeline,
      jobPerformance,
    };
  }

  private buildJobPerformance(
    jobs: JobStatsRow[],
    applications: ApplicationStatsRow[],
    invitations: InvitationStatsRow[],
    views: JobViewRow[],
  ): JobPerformanceItem[] {
    const viewsByJob = new Map<number, number>();
    for (const view of views) {
      viewsByJob.set(view.job_id, (viewsByJob.get(view.job_id) ?? 0) + 1);
    }

    const appsByJob = new Map<number, ApplicationStatsRow[]>();
    for (const app of applications) {
      const list = appsByJob.get(app.job_id) ?? [];
      list.push(app);
      appsByJob.set(app.job_id, list);
    }

    const invsByJob = new Map<number, InvitationStatsRow[]>();
    for (const inv of invitations) {
      const list = invsByJob.get(inv.job_id) ?? [];
      list.push(inv);
      invsByJob.set(inv.job_id, list);
    }

    return jobs
      .map((job) => {
        const jobApps = appsByJob.get(job.id) ?? [];
        const jobInvs = invsByJob.get(job.id) ?? [];
        const applicationsCount = jobApps.length;
        const shortlistedCount = jobApps.filter(
          (a) => a.status === ApplicationStatus.Shortlisted,
        ).length;
        const interviewCount = jobApps.filter(
          (a) => a.status === ApplicationStatus.InterviewScheduled,
        ).length;
        const hiredOrOfferedCount = jobApps.filter((a) => isHiredOrOffered(a.status)).length;
        const conversionRate =
          applicationsCount > 0 ? roundToTwo((hiredOrOfferedCount / applicationsCount) * 100) : 0;

        const viewsCount = viewsByJob.get(job.id) ?? 0;

        return {
          jobId: job.id,
          title: job.title ?? `Job #${job.id}`,
          status: job.status ?? "Unknown",
          quantity: job.quantity,
          viewsCount,
          viewToApplyRate: ratePercent(applicationsCount, viewsCount),
          applicationsCount,
          shortlistedCount,
          interviewCount,
          hiredOrOfferedCount,
          conversionRate,
          invitationsSent: jobInvs.length,
          invitationsAccepted: jobInvs.filter((i) => i.status === InvitationStatus.Accepted).length,
        };
      })
      .sort((a, b) => b.applicationsCount - a.applicationsCount);
  }

  async exportJobPerformanceCsv(
    companyId: number,
    query: AdvancedStatsQueryDTO,
    requester?: StatsRequester,
  ): Promise<string> {
    await this.authorizeAndGetCompany(companyId, requester);

    const range = resolveDateRange(query);
    const currentFilter = {
      fromIso: range.fromIso,
      toIso: range.toIso,
      jobId: query.job_id,
    };

    const [jobs, applications, invitations] = await Promise.all([
      companyStatsRepository.findJobsByCompany(companyId, query.job_id),
      companyStatsRepository.findApplicationsByCompany(companyId, currentFilter),
      companyStatsRepository.findInvitationsByCompany(companyId, currentFilter),
    ]);

    const views = jobs.length
      ? await jobViewsRepository.findByJobIds(
          jobs.map((j) => j.id),
          currentFilter,
        )
      : [];
    const jobPerformance = this.buildJobPerformance(jobs, applications, invitations, views);

    const headers = [
      "Job ID",
      "Job Title",
      "Status",
      "Target Quantity",
      "Views",
      "View to Apply Rate (%)",
      "Total Applications",
      "Shortlisted",
      "Interview Scheduled",
      "Hired / Offered",
      "Conversion Rate (%)",
      "Invitations Sent",
      "Invitations Accepted",
    ];

    const lines = [headers.join(",")];
    for (const item of jobPerformance) {
      lines.push(
        [
          escapeCsvCell(item.jobId),
          escapeCsvCell(item.title),
          escapeCsvCell(item.status),
          escapeCsvCell(item.quantity),
          escapeCsvCell(item.viewsCount),
          escapeCsvCell(item.viewToApplyRate),
          escapeCsvCell(item.applicationsCount),
          escapeCsvCell(item.shortlistedCount),
          escapeCsvCell(item.interviewCount),
          escapeCsvCell(item.hiredOrOfferedCount),
          escapeCsvCell(item.conversionRate),
          escapeCsvCell(item.invitationsSent),
          escapeCsvCell(item.invitationsAccepted),
        ].join(","),
      );
    }

    return `\uFEFF${lines.join("\n")}`;
  }
}

export default new CompanyStatsService();
