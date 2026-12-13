// src/handlers/company.stats.handler.ts
import { Request, Response } from "express";
import { BadRequestError, NotFoundError } from "@/utils/errors";
import { supabase } from "@/config/supabase";
import { MessageUtil } from "@/utils/MessageUtil";
import { advancedStatsQuerySchema } from "@/dtos/company/AdvancedStats.dto";
import companyStatsService from "@/services/company_stats.service";
import validate from "@/utils/validate";

function parseCompanyIdParam(rawId: string | string[] | undefined): number {
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId;
  const companyId = Number(idValue);
  if (!idValue || !Number.isInteger(companyId) || companyId <= 0) {
    throw new BadRequestError({ message: MessageUtil.get("INVALID_COMPANY_ID") });
  }
  return companyId;
}

export async function getCompanyStats(req: Request, res: Response) {
  const companyIdStr = req.params.id;
  const yearParam = req.query.year as string;

  if (!companyIdStr) {
    throw new NotFoundError({ message: MessageUtil.get("COMPANY_ID_IS_REQUIRED") });
  }

  const companyId = Number(companyIdStr);
  const year = yearParam ? parseInt(yearParam) : new Date().getFullYear();

  if (isNaN(companyId) || companyId <= 0) {
    throw new NotFoundError({ message: MessageUtil.get("INVALID_COMPANY_ID") });
  }

  if (yearParam && (isNaN(year) || year < 2000 || year > 2100)) {
    throw new NotFoundError({ message: MessageUtil.get("INVALID_YEAR_PARAMETER") });
  }

  try {
    const { data, error } = await supabase.rpc("get_company_statistics", {
      company_id_param: companyId,
      year_param: year,
    });

    if (error) {
      console.error("RPC Error:", error);
      throw new Error("Failed to fetch statistics");
    }

    const stats = typeof data === "string" ? JSON.parse(data) : data;

    res.status(200).json({
      success: true,
      data: {
        selectedYear: stats.selected_year || year,
        availableYears: stats.available_years || [],
        overview: {
          totalJobs: stats.total_jobs || 0,
          activeJobs: stats.active_jobs || 0,
          closedJobs: stats.closed_jobs || 0,
          totalApplications: stats.total_applications || 0,
          successfulApplications: stats.successful_applications || 0,
          successRate: stats.success_rate || 0,
        },
        timeline: {
          jobsByMonth: stats.jobs_by_month || {},
          applicationsByMonth: stats.applications_by_month || {},
        },
        categories: {
          employmentTypes: stats.employment_types || {},
          topSkills: stats.top_skills || {},
        },
      },
    });
  } catch (error: unknown) {
    console.error("🔥 getCompanyStats failed:", error);
    res.status(500).json({
      success: false,
      message: MessageUtil.get("FAILED_TO_FETCH_COMPANY_STATISTICS"),
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
}

export async function getCompanyAdvancedStats(req: Request, res: Response) {
  const companyId = parseCompanyIdParam(req.params.id);
  const query = validate.schema_validate(advancedStatsQuerySchema, req.query);

  const data = await companyStatsService.getAdvancedStats(companyId, query, {
    userId: req.user?.userId,
    role: req.user?.role,
  });

  res.status(200).json({
    success: true,
    data,
  });
}

export async function exportCompanyAdvancedStats(req: Request, res: Response) {
  const companyId = parseCompanyIdParam(req.params.id);
  const query = validate.schema_validate(advancedStatsQuerySchema, req.query);

  const csv = await companyStatsService.exportJobPerformanceCsv(companyId, query, {
    userId: req.user?.userId,
    role: req.user?.role,
  });

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="company-${companyId}-recruitment-stats.csv"`);
  res.status(200).send(csv);
}
