import { z } from "zod";
import { ApplicationService } from "@/services/applications.service";
import ApplicationRepository from "@/repositories/application.repository";
import RecommendationService from "@/services/recommendation.service";
import cvScoringService from "@/services/cv_scoring.service";
import careerAdviceService from "@/services/career_advice.service";
import jobsService from "@/services/jobs.service";
import { ApplicationStatus } from "@/types/common";
import { ApplicationCardItem, JobCardItem } from "../chatbot.types";
import { AgentTool } from "./tool.registry";

const getMyApplicationsSchema = z.object({
  statuses: z.array(z.string()).max(8).optional(),
  limit: z.number().int().min(1).max(10).optional(),
});

const getRecommendedJobsSchema = z.object({
  limit: z.number().int().min(1).max(6).optional(),
});

const analyzeCvForJobSchema = z.object({
  jobId: z.number().int().positive().optional(),
});

const getCareerAdviceSchema = z.object({});

function requireUserId(userId: number | undefined): number {
  if (userId === undefined) {
    throw new Error("Authentication required for student tools.");
  }
  return userId;
}

export const studentTools: AgentTool<any>[] = [
  {
    name: "get_my_applications",
    description: "List the authenticated student's own job applications and their current statuses and AI CV scores.",
    allowedRoles: ["Student"],
    labelVi: "Đang kiểm tra đơn ứng tuyển của bạn...",
    labelEn: "Checking your applications...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        statuses: {
          type: "array",
          items: { type: "string" },
          description: "Optional filter by status, e.g. ['Applied', 'Interview_Scheduled', 'Offered']",
        },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max applications to return (default 10)" },
      },
    },
    schema: getMyApplicationsSchema,
    async execute(args: z.infer<typeof getMyApplicationsSchema>, ctx) {
      const userId = requireUserId(ctx.userId);
      const limit = Math.min(args.limit ?? 10, 10);

      const result = await ApplicationService.findAll({
        user_id: userId,
        ...(args.statuses && args.statuses.length > 0 ? { statuses: args.statuses as ApplicationStatus[] } : {}),
        page: 1,
        limit,
      });

      const apps = Array.isArray(result?.data) ? result.data : [];
      if (apps.length === 0) {
        return { llmSummary: "The student has no matching job applications yet." };
      }

      const items: ApplicationCardItem[] = apps.map((app: any) => ({
        id: Number(app.id),
        jobId: Number(app.job_id ?? app.job?.id ?? 0),
        jobTitle: String(app.job?.title ?? `Job #${app.job_id ?? "?"}`),
        ...(app.company?.name || app.job?.company?.name
          ? { companyName: String(app.company?.name ?? app.job?.company?.name) }
          : {}),
        status: String(app.status ?? "Applied"),
        ...(app.submitted_at ? { submittedAt: String(app.submitted_at) } : {}),
        cvScore: app.cv_score !== undefined ? app.cv_score : null,
      }));

      const lines = items.map(
        (a) =>
          `- App #${a.id}: ${a.jobTitle} @ ${a.companyName ?? "N/A"} | Status: ${a.status} | CV Score: ${a.cvScore ?? "N/A"}`,
      );

      return {
        llmSummary: `Found ${items.length} application(s):\n${lines.join("\n")}`,
        blocks: [{ type: "application_list", title: "Đơn ứng tuyển của bạn", items }],
      };
    },
  },
  {
    name: "get_recommended_jobs",
    description: "Get personalized job recommendations for the authenticated student based on their profile, skills, and history.",
    allowedRoles: ["Student"],
    labelVi: "Đang tìm việc làm phù hợp với hồ sơ...",
    labelEn: "Finding recommended jobs...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 6, description: "Max recommended jobs (default 5)" },
      },
    },
    schema: getRecommendedJobsSchema,
    async execute(args: z.infer<typeof getRecommendedJobsSchema>, ctx) {
      const userId = requireUserId(ctx.userId);
      const limit = Math.min(args.limit ?? 5, 6);
      const recService = new RecommendationService();
      const jobs = await recService.recommendJobsForStudent(userId, limit);

      if (!jobs || jobs.length === 0) {
        return { llmSummary: "No personalized recommendations found yet. Suggest completing skills in profile." };
      }

      const items: JobCardItem[] = jobs.slice(0, limit).map((job: any) => ({
        id: Number(job.id),
        title: String(job.title ?? "Untitled job"),
        ...(job.company?.name ? { companyName: String(job.company.name) } : {}),
        ...(job.company?.logo ? { companyLogo: String(job.company.logo) } : {}),
        ...(job.salary_text ? { salaryText: String(job.salary_text) } : {}),
        ...(job.match_percentage !== undefined ? { matchPercentage: Number(job.match_percentage) } : {}),
        ...(job.job_deadline ? { deadline: String(job.job_deadline) } : {}),
      }));

      const lines = items.map(
        (j) => `- [#${j.id}] ${j.title} @ ${j.companyName ?? "N/A"} | Match: ${j.matchPercentage ?? 0}%`,
      );

      return {
        llmSummary: `Top ${items.length} recommended job(s):\n${lines.join("\n")}`,
        blocks: [{ type: "job_cards", title: "Gợi ý việc làm dành cho bạn", items }],
      };
    },
  },
  {
    name: "analyze_cv_for_job",
    description:
      "Score and analyze how well the authenticated student's CV and profile match a specific job (uses existing application score if already applied, or previews score before applying). Defaults to currentJobId from page context.",
    allowedRoles: ["Student"],
    labelVi: "Đang đối chiếu CV với tin tuyển dụng...",
    labelEn: "Analyzing your CV against the job...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        jobId: { type: "integer", description: "Target job ID. Omit to use currentJobId from pageContext." },
      },
    },
    schema: analyzeCvForJobSchema,
    async execute(args: z.infer<typeof analyzeCvForJobSchema>, ctx) {
      const userId = requireUserId(ctx.userId);
      const jobId = args.jobId ?? ctx.pageContext?.currentJobId;
      if (!jobId) {
        return {
          llmSummary: "Please specify a jobId or open a job detail page so I can analyze your CV against it.",
        };
      }

      const [existingApp, job] = await Promise.all([
        ApplicationRepository.findOne({ user_id: userId, job_id: jobId }),
        jobsService.findOne({ jobId }).catch(() => null),
      ]);

      const scoreResult = existingApp
        ? await cvScoringService.scoreApplication(existingApp.id)
        : await cvScoringService.scoreStudentAgainstJob(userId, jobId);

      const matchedSkills: string[] = Array.isArray(scoreResult.matched_skills) ? scoreResult.matched_skills : [];
      const missingRequirements: string[] = Array.isArray(scoreResult.missing_requirements)
        ? scoreResult.missing_requirements
        : [];
      const missingNiceToHaves: string[] = Array.isArray((scoreResult as any).missing_nice_to_haves)
        ? (scoreResult as any).missing_nice_to_haves
        : [];
      const analysis = String(scoreResult.analysis ?? "").slice(0, 500);
      const jobTitle = job?.title ? String(job.title) : `Job #${jobId}`;

      return {
        llmSummary: [
          `CV Match for ${jobTitle} (Job #${jobId})${existingApp ? " [from submitted application]" : " [pre-apply preview]"}:`,
          `Score: ${scoreResult.score}/100`,
          `Matched skills: ${matchedSkills.slice(0, 12).join(", ") || "None"}`,
          `Missing requirements: ${missingRequirements.slice(0, 10).join(", ") || "None"}`,
          analysis ? `Analysis: ${analysis}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        blocks: [
          {
            type: "cv_match_card",
            data: {
              jobId,
              jobTitle,
              score: Number(scoreResult.score ?? 0),
              analysis,
              matchedSkills,
              missingRequirements,
              ...(missingNiceToHaves.length > 0 ? { missingNiceToHaves } : {}),
            },
          },
        ],
      };
    },
  },
  {
    name: "get_career_advice",
    description:
      "Analyze the authenticated student's profile against the job market to produce skill gaps, recommended career paths, and actionable next steps.",
    allowedRoles: ["Student"],
    labelVi: "Đang phân tích lộ trình & kỹ năng cần bổ sung...",
    labelEn: "Generating career advice...",
    parametersJsonSchema: {
      type: "object",
      properties: {},
    },
    schema: getCareerAdviceSchema,
    async execute(_args, ctx) {
      const userId = requireUserId(ctx.userId);
      const advice = await careerAdviceService.generateAdvice(userId);

      const llmSummary = [
        `Profile analysis: ${advice.profile_analysis}`,
        `Skill gaps: ${advice.skill_gaps.join(", ") || "None identified"}`,
        `Recommended career paths: ${advice.recommended_career_paths.join(", ") || "N/A"}`,
        `Actionable steps: ${advice.actionable_steps.join(" | ") || "N/A"}`,
      ].join("\n");

      return {
        llmSummary,
        blocks: [
          {
            type: "skill_gap_card",
            data: {
              profileAnalysis: advice.profile_analysis,
              skillGaps: advice.skill_gaps,
              recommendedCareerPaths: advice.recommended_career_paths,
              actionableSteps: advice.actionable_steps,
            },
          },
        ],
      };
    },
  },
];
