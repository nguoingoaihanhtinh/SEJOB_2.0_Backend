import { z } from "zod";
import jobsService from "@/services/jobs.service";
import companyService from "@/services/company.service";
import { JobCardItem } from "../chatbot.types";
import { AgentTool } from "./tool.registry";

function extractLocation(job: any): string | undefined {
  const branches = Array.isArray(job?.company_branches) ? job.company_branches : [];
  const first = branches[0];
  if (!first) return undefined;
  return first.province?.name || first.city || first.address || first.name || undefined;
}

function formatSalary(job: any): string | undefined {
  if (typeof job?.salary_text === "string" && job.salary_text.trim()) {
    return job.salary_text.trim();
  }
  const from = job?.salary_from;
  const to = job?.salary_to;
  const currency = job?.salary_currency || "VND";
  if (from && to) return `${from} - ${to} ${currency}`;
  if (from) return `Từ ${from} ${currency}`;
  if (to) return `Đến ${to} ${currency}`;
  return undefined;
}

function toJobCardItem(job: any): JobCardItem {
  const location = extractLocation(job);
  const salaryText = formatSalary(job);
  const companyName = job?.company?.name;
  const companyLogo = job?.company?.logo;
  const deadline = job?.job_deadline;

  return {
    id: Number(job.id),
    title: String(job.title ?? "Untitled job"),
    ...(companyName ? { companyName: String(companyName) } : {}),
    ...(companyLogo ? { companyLogo: String(companyLogo) } : {}),
    ...(location ? { location: String(location) } : {}),
    ...(salaryText ? { salaryText } : {}),
    ...(deadline ? { deadline: String(deadline) } : {}),
  };
}

const searchJobsSchema = z.object({
  keyword: z.string().max(120).optional(),
  location: z.string().max(80).optional(),
  minSalary: z.number().nonnegative().optional(),
  limit: z.number().int().min(1).max(6).optional(),
});

const getJobDetailSchema = z.object({
  jobId: z.number().int().positive().optional(),
});

const searchCompaniesSchema = z.object({
  keyword: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(5).optional(),
});

export const publicTools: AgentTool<any>[] = [
  {
    name: "search_jobs",
    description:
      "Search currently open jobs in SEJobs (via Elasticsearch). Supports optional keyword, location text, minimum salary filter, and limit (max 6).",
    allowedRoles: ["Guest", "Student", "Employer", "Admin"],
    labelVi: "Đang tìm việc làm phù hợp...",
    labelEn: "Searching open jobs...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "Role, skill, or title keyword, e.g. 'Backend NodeJS', 'React Intern'" },
        location: { type: "string", description: "Optional city/district keyword, e.g. 'Hồ Chí Minh', 'Thủ Đức'" },
        minSalary: { type: "number", description: "Optional minimum salary threshold (numeric)" },
        limit: { type: "integer", minimum: 1, maximum: 6, description: "Max jobs to return (default 5)" },
      },
    },
    schema: searchJobsSchema,
    async execute(args: z.infer<typeof searchJobsSchema>, ctx) {
      const limit = Math.min(args.limit ?? 5, 6);
      const fetchLimit = args.location || args.minSalary !== undefined ? 15 : limit;

      const result = await jobsService.list({
        ...(args.keyword ? { keyword: args.keyword } : {}),
        page: 1,
        limit: fetchLimit,
        ...(ctx.userId !== undefined ? { current_user_id: ctx.userId } : {}),
      });

      let jobs = Array.isArray(result?.data) ? result.data : [];

      if (args.location) {
        const needle = args.location.trim().toLowerCase();
        jobs = jobs.filter((job: any) => {
          const branches = Array.isArray(job?.company_branches) ? job.company_branches : [];
          return branches.some((b: any) =>
            [b?.province?.name, b?.ward?.name, b?.address, b?.name]
              .filter(Boolean)
              .some((field: string) => field.toLowerCase().includes(needle)),
          );
        });
      }

      if (args.minSalary !== undefined) {
        const min = args.minSalary;
        jobs = jobs.filter((job: any) => {
          const salaryTo = Number(job?.salary_to ?? 0);
          const salaryFrom = Number(job?.salary_from ?? 0);
          return salaryTo >= min || salaryFrom >= min;
        });
      }

      const selected = jobs.slice(0, limit);
      if (selected.length === 0) {
        return {
          llmSummary: "No open jobs matched the specified filters.",
        };
      }

      const items = selected.map(toJobCardItem);
      const summaryLines = items.map(
        (j) =>
          `- [#${j.id}] ${j.title} @ ${j.companyName ?? "N/A"} | Location: ${j.location ?? "N/A"} | Salary: ${j.salaryText ?? "Thỏa thuận"} | Deadline: ${j.deadline ?? "N/A"}`,
      );

      return {
        llmSummary: `Found ${items.length} open job(s):\n${summaryLines.join("\n")}`,
        blocks: [
          {
            type: "job_cards",
            title: args.keyword ? `Việc làm phù hợp với "${args.keyword}"` : "Việc làm đang mở",
            items,
          },
        ],
      };
    },
  },
  {
    name: "get_job_detail",
    description:
      "Get detailed information (requirements, responsibilities, skills, benefits, deadline) for a specific job ID. If omitted, uses currentJobId from page context.",
    allowedRoles: ["Guest", "Student", "Employer", "Admin"],
    labelVi: "Đang đọc chi tiết tin tuyển dụng...",
    labelEn: "Loading job details...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        jobId: { type: "integer", description: "Job ID. Omit to use currentJobId from pageContext." },
      },
    },
    schema: getJobDetailSchema,
    async execute(args: z.infer<typeof getJobDetailSchema>, ctx) {
      const jobId = args.jobId ?? ctx.pageContext?.currentJobId;
      if (!jobId) {
        return {
          llmSummary: "No jobId provided and no currentJobId is available in pageContext.",
        };
      }

      const job: any = await jobsService.findOne({ jobId });
      const skills = (Array.isArray(job.skills) ? job.skills : [])
        .map((s: any) => s?.name)
        .filter(Boolean)
        .join(", ");
      const levels = (Array.isArray(job.levels) ? job.levels : [])
        .map((l: any) => l?.name)
        .filter(Boolean)
        .join(", ");
      const reqs = (Array.isArray(job.requirement) ? job.requirement : []).slice(0, 6).join("; ");
      const desc = typeof job.description === "string" ? job.description.replace(/\s+/g, " ").trim().slice(0, 350) : "";

      const card = toJobCardItem(job);
      const llmSummary = [
        `Job #${job.id}: ${job.title} @ ${job.company?.name ?? "N/A"}`,
        `Status: ${job.status ?? "N/A"} | Level: ${levels || "N/A"} | Salary: ${card.salaryText ?? "Thỏa thuận"} | Location: ${card.location ?? "N/A"} | Deadline: ${card.deadline ?? "N/A"}`,
        `Skills: ${skills || "N/A"}`,
        reqs ? `Key requirements: ${reqs}` : "",
        desc ? `Description snippet: ${desc}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      return {
        llmSummary,
        blocks: [{ type: "job_cards", title: "Chi tiết việc làm", items: [card] }],
      };
    },
  },
  {
    name: "search_companies",
    description: "Search active companies registered on SEJobs by name or keyword.",
    allowedRoles: ["Guest", "Student", "Employer", "Admin"],
    labelVi: "Đang tra cứu thông tin công ty...",
    labelEn: "Searching companies...",
    parametersJsonSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "Company name keyword" },
        limit: { type: "integer", minimum: 1, maximum: 5, description: "Max companies to return (default 5)" },
      },
    },
    schema: searchCompaniesSchema,
    async execute(args: z.infer<typeof searchCompaniesSchema>) {
      const limit = Math.min(args.limit ?? 5, 5);
      const result = await companyService.findAll({
        ...(args.keyword ? { keyword: args.keyword } : {}),
        page: 1,
        limit,
      });

      const companies = Array.isArray(result?.data) ? result.data : [];
      if (companies.length === 0) {
        return { llmSummary: "No companies matched the search query." };
      }

      const lines = companies.map((c: any) => {
        const stack = Array.isArray(c.tech_stack) ? c.tech_stack.slice(0, 6).join(", ") : "";
        return `- [#${c.id}] ${c.name} | Verified: ${c.is_verified ? "Yes" : "No"} | Employees: ${c.employee_count ?? "N/A"}${stack ? ` | Tech: ${stack}` : ""}`;
      });

      return {
        llmSummary: `Found ${companies.length} company/companies:\n${lines.join("\n")}`,
      };
    },
  },
];
