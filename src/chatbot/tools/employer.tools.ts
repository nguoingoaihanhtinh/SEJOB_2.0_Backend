import { z } from "zod";
import companyRepository from "@/repositories/company.repository";
import jobRepository from "@/repositories/job.repository";
import ApplicationRepository from "@/repositories/application.repository";
import { ApplicationService } from "@/services/applications.service";
import companyStatsService from "@/services/company_stats.service";
import RecommendationService from "@/services/recommendation.service";
import { ApplicationStatus } from "@/types/common";
import { AgentContext, CandidateCompareItem } from "../chatbot.types";
import { AgentTool } from "./tool.registry";

async function resolveEmployerCompanyId(ctx: AgentContext): Promise<number> {
  if (ctx.companyId !== undefined) return ctx.companyId;
  if (ctx.userId === undefined) {
    throw new Error("Authentication required for employer tools.");
  }

  const company = await companyRepository.findSummaryByUserId(ctx.userId);
  if (!company) {
    throw new Error("No company profile is linked to this account.");
  }
  ctx.companyId = company.id;
  return company.id;
}

function summarizeBreakdown(raw: unknown): Record<string, { score: number; max: number }> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const b = raw as Record<string, any>;
  const out: Record<string, { score: number; max: number }> = {};

  if (b.technical_skills?.total) {
    out.technical_skills = {
      score: Number(b.technical_skills.total.score ?? 0),
      max: Number(b.technical_skills.total.max ?? 0),
    };
  }
  if (b.academic?.total) {
    out.academic = {
      score: Number(b.academic.total.score ?? 0),
      max: Number(b.academic.total.max ?? 0),
    };
  }
  if (b.projects?.total) {
    out.projects = {
      score: Number(b.projects.total.score ?? 0),
      max: Number(b.projects.total.max ?? 0),
    };
  }
  if (b.certifications) {
    out.certifications = {
      score: Number(b.certifications.score ?? 0),
      max: Number(b.certifications.max ?? 0),
    };
  }
  if (b.experience) {
    out.experience = {
      score: Number(b.experience.score ?? 0),
      max: Number(b.experience.max ?? 0),
    };
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

const searchMyApplicantsSchema = z.object({
  jobId: z.number().int().positive().optional(),
  statuses: z.array(z.string()).max(8).optional(),
  keyword: z.string().max(100).optional(),
  tag: z.string().max(50).optional(),
  minScore: z.number().min(0).max(100).optional(),
  limit: z.number().int().min(1).max(10).optional(),
});

const compareApplicantsSchema = z.object({
  applicationIds: z.array(z.number().int().positive()).min(2).max(4),
});

const getRecruitmentAnalyticsSchema = z.object({
  preset: z.enum(["7d", "30d", "90d", "all"]).optional(),
  jobId: z.number().int().positive().optional(),
});

const findMatchingCandidatesSchema = z.object({
  jobId: z.number().int().positive(),
  limit: z.number().int().min(1).max(6).optional(),
});

export const employerTools: AgentTool<any>[] = [
  {
    name: "search_my_applicants",
    description:
      "Search and filter applicants belonging strictly to the employer's own company by job, status, keyword, tag, or minimum AI CV score.",
    allowedRoles: ["Employer", "Admin"],
    labelVi: "Đang lọc danh sách ứng viên...",
    labelEn: "Filtering your applicants...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        jobId: { type: "integer", description: "Optional job ID (must belong to your company)" },
        statuses: { type: "array", items: { type: "string" }, description: "Optional statuses filter" },
        keyword: { type: "string", description: "Search applicant name/email/phone" },
        tag: { type: "string", description: "Optional employer tag filter" },
        minScore: { type: "number", minimum: 0, maximum: 100, description: "Minimum AI CV score" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max applicants (default 8)" },
      },
    },
    schema: searchMyApplicantsSchema,
    async execute(args: z.infer<typeof searchMyApplicantsSchema>, ctx) {
      const companyId = await resolveEmployerCompanyId(ctx);
      const limit = Math.min(args.limit ?? 8, 10);

      if (args.jobId !== undefined) {
        const { job } = await jobRepository.findOne(args.jobId);
        if (!job || job.company_id !== companyId) {
          throw new Error("Permission denied: this job does not belong to your company.");
        }
      }

      let ids: number[] | undefined;
      if (args.keyword || args.tag) {
        ids = await ApplicationRepository.findIdsForCompany({
          companyId,
          ...(args.keyword ? { keyword: args.keyword } : {}),
          ...(args.tag ? { tag: args.tag } : {}),
          jobId: args.jobId ?? null,
        });
        if (ids.length === 0) {
          return { llmSummary: "No applicants matched your search filters." };
        }
      }

      const fetchLimit = args.minScore !== undefined ? 50 : limit;
      const result = await ApplicationService.findAll({
        company_id: companyId,
        ...(args.jobId !== undefined ? { job_id: args.jobId } : {}),
        ...(args.statuses && args.statuses.length > 0 ? { statuses: args.statuses as ApplicationStatus[] } : {}),
        ...(ids ? { ids } : {}),
        page: 1,
        limit: fetchLimit,
      });

      let apps = Array.isArray(result?.data) ? result.data : [];
      if (args.minScore !== undefined) {
        const min = args.minScore;
        apps = apps.filter((a: any) => typeof a.cv_score === "number" && a.cv_score >= min);
      }

      apps.sort((a: any, b: any) => (b.cv_score ?? -1) - (a.cv_score ?? -1));
      const selected = apps.slice(0, limit);

      if (selected.length === 0) {
        return { llmSummary: "No applicants found matching the specified criteria." };
      }

      const lines = selected.map(
        (a: any) =>
          `- App #${a.id}: ${a.full_name} | Job: ${a.job?.title ?? `#${a.job_id}`} | Status: ${a.status} | AI Score: ${a.cv_score ?? "Unscored"}`,
      );

      return {
        llmSummary: `Found ${selected.length} applicant(s) for your company:\n${lines.join("\n")}`,
      };
    },
  },
  {
    name: "compare_applicants",
    description:
      "Compare 2 to 4 applicants belonging to the employer's own company side-by-side by AI CV score, breakdown, matched skills, and missing requirements.",
    allowedRoles: ["Employer", "Admin"],
    labelVi: "Đang so sánh các ứng viên...",
    labelEn: "Comparing candidates...",
    parametersJsonSchema: {
      type: "object",
      required: ["applicationIds"],
      properties: {
        applicationIds: {
          type: "array",
          items: { type: "integer" },
          minItems: 2,
          maxItems: 4,
          description: "List of 2 to 4 application IDs belonging to your company",
        },
      },
    },
    schema: compareApplicantsSchema,
    async execute(args: z.infer<typeof compareApplicantsSchema>, ctx) {
      const companyId = await resolveEmployerCompanyId(ctx);
      const uniqueIds = Array.from(new Set(args.applicationIds)).slice(0, 4);

      const loaded = await Promise.all(
        uniqueIds.map((id) => ApplicationRepository.findOne({ id })),
      );

      // Fail-closed ownership verification for every requested application
      const unauthorizedOrMissing = uniqueIds.filter((_, idx) => {
        const app = loaded[idx];
        return !app || app.company_id !== companyId;
      });

      if (unauthorizedOrMissing.length > 0) {
        throw new Error(
          `Permission denied or application not found for IDs: ${unauthorizedOrMissing.join(", ")}`,
        );
      }

      const items: CandidateCompareItem[] = loaded.map((app: any) => {
        const breakdownSummary = summarizeBreakdown(app.cv_score_breakdown);
        return {
          applicationId: Number(app.id),
          fullName: String(app.full_name ?? "Candidate"),
          status: String(app.status ?? "Applied"),
          cvScore: app.cv_score !== undefined ? app.cv_score : null,
          matchedSkills: Array.isArray(app.cv_matched_skills) ? app.cv_matched_skills : [],
          missingRequirements: Array.isArray(app.cv_missing_requirements) ? app.cv_missing_requirements : [],
          ...(breakdownSummary ? { breakdownSummary } : {}),
        };
      });

      const firstApp: any = loaded[0];
      const jobTitle = firstApp?.job?.title ? String(firstApp.job.title) : undefined;

      const summaryLines = items.map(
        (c) =>
          `- App #${c.applicationId} ${c.fullName}: Score=${c.cvScore ?? "N/A"} | Status=${c.status} | Matched=[${c.matchedSkills.slice(0, 5).join(", ")}] | Missing=[${c.missingRequirements.slice(0, 4).join(", ")}]`,
      );

      return {
        llmSummary: `Side-by-side comparison (${items.length} candidates):\n${summaryLines.join("\n")}`,
        blocks: [
          {
            type: "candidate_comparison",
            ...(jobTitle ? { jobTitle } : {}),
            items,
          },
        ],
      };
    },
  },
  {
    name: "get_recruitment_analytics",
    description:
      "Retrieve recruitment analytics for the employer's company (views, applications, view-to-apply rate, hired/offered count, conversion rate, average time-to-hire, cumulative funnel).",
    allowedRoles: ["Employer", "Admin"],
    labelVi: "Đang tổng hợp số liệu tuyển dụng...",
    labelEn: "Loading recruitment analytics...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        preset: { type: "string", enum: ["7d", "30d", "90d", "all"], description: "Date range preset (default 30d)" },
        jobId: { type: "integer", description: "Optional job ID filter" },
      },
    },
    schema: getRecruitmentAnalyticsSchema,
    async execute(args: z.infer<typeof getRecruitmentAnalyticsSchema>, ctx) {
      const companyId = await resolveEmployerCompanyId(ctx);
      if (ctx.userId === undefined) {
        throw new Error("Authentication required.");
      }

      const stats = await companyStatsService.getAdvancedStats(
        companyId,
        {
          preset: args.preset ?? "30d",
          ...(args.jobId !== undefined ? { job_id: args.jobId } : {}),
        } as any,
        { userId: ctx.userId, role: ctx.role },
      );

      const ov = stats.overview;
      const funnelText = stats.funnel.map((f) => `${f.status}: ${f.count}`).join(" → ");

      return {
        llmSummary: [
          `Recruitment analytics for ${stats.company.name ?? `Company #${companyId}`} (${stats.filters.preset}):`,
          `- Jobs: ${ov.totalJobs} total / ${ov.activeJobs} active`,
          `- Views: ${ov.viewsCount} | Applications: ${ov.totalApplications} | View-to-Apply: ${ov.viewToApplyRate ?? "N/A"}%`,
          `- Offered/Hired: ${ov.hiredOrOfferedCount} | Conversion: ${ov.conversionRate}% | Avg Time-to-Hire: ${ov.averageTimeToHireHours ?? "N/A"}h`,
          `- Funnel: ${funnelText || "No data"}`,
          `- Invitations: ${stats.invitations.totalSent} sent, ${stats.invitations.accepted} accepted (${stats.invitations.acceptanceRate}%)`,
        ].join("\n"),
      };
    },
  },
  {
    name: "find_matching_candidates",
    description:
      "Find opt-in student candidates who match a specific job owned by the employer's company (excluding students who already applied).",
    allowedRoles: ["Employer", "Admin"],
    labelVi: "Đang tìm ứng viên tiềm năng phù hợp...",
    labelEn: "Finding matching candidates...",
    parametersJsonSchema: {
      type: "object",
      required: ["jobId"],
      properties: {
        jobId: { type: "integer", description: "Target job ID belonging to your company" },
        limit: { type: "integer", minimum: 1, maximum: 6, description: "Max candidates to return (default 5)" },
      },
    },
    schema: findMatchingCandidatesSchema,
    async execute(args: z.infer<typeof findMatchingCandidatesSchema>, ctx) {
      const companyId = await resolveEmployerCompanyId(ctx);
      const { job } = await jobRepository.findOne(args.jobId);
      if (!job || job.company_id !== companyId) {
        throw new Error("Permission denied: this job does not belong to your company.");
      }

      const recService = new RecommendationService();
      const candidates = await recService.findMatchingStudentsForJob(args.jobId, Math.min(args.limit ?? 5, 6), {
        excludeApplied: true,
        requesterUserId: ctx.userId,
        requesterRole: ctx.role,
      });

      if (!candidates || candidates.length === 0) {
        return { llmSummary: "No matching opt-in candidates found for this job right now." };
      }

      const lines = candidates.map((c: any) => {
        const name = `${c.users?.first_name ?? ""} ${c.users?.last_name ?? ""}`.trim() || `Student #${c.user_id ?? c.id}`;
        const skills = Array.isArray(c.skills) ? c.skills.slice(0, 6).join(", ") : "";
        return `- ${name} | Match: ${c.match_percentage ?? 0}% | Invitation: ${c.invitation_status ?? "none"}${skills ? ` | Skills: ${skills}` : ""}`;
      });

      return {
        llmSummary: `Top ${candidates.length} matching opt-in candidate(s) for "${job.title}":\n${lines.join("\n")}`,
      };
    },
  },
];
