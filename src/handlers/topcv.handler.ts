import { Request, Response } from "express";
import axios, { AxiosResponse } from "axios";
import {
  getTopCVAccessToken,
  invalidateTopCVToken,
  TOPCV_BROWSER_HEADERS,
} from "@/utils/topcv-auth";
import { MY_PROVINCE_ID_TO_TOPCV_ID } from "@/utils/cityMapper";
import { getPrimaryTopCVCategory } from "@/utils/categoryMapper";
import { getTopCVExpIds } from "@/utils/levelMapper";
import { MessageUtil } from "@/utils/MessageUtil";
import logger from "@/utils/logger";

type TopCVJobRecord = Record<string, unknown>;

interface TopCVPaginatedResponse {
  success?: boolean;
  message?: string;
  data?: {
    data?: TopCVJobRecord[];
    total?: number;
    perPage?: number;
    currentPage?: number;
  };
}

interface TopCVDetailResponse {
  success?: boolean;
  message?: string;
  data?: TopCVJobRecord;
}

interface TopCVJobsQueryParams {
  page?: number | undefined;
  per_page?: number | undefined;
  keyword?: string | undefined;
  city_id?: string | undefined;
  province_ids?: string | undefined;
  category_ids?: string | undefined;
  category_id?: string | undefined;
  level_ids?: string | undefined;
  exp_id?: string | undefined;
}

const topCVTotalCache = new Map<string, { total: number; timestamp: number }>();
const CACHE_TTL = 5 * 60 * 1000;

function getQueryString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

function extractAxiosErrorMeta(error: unknown): Record<string, unknown> {
  if (axios.isAxiosError(error)) {
    return {
      message: error.message,
      status: error.response?.status,
      code: error.code,
      url: error.config?.url,
    };
  }
  return {
    message: error instanceof Error ? error.message : String(error),
  };
}

async function fetchTopCVJobs(
  queryParams: TopCVJobsQueryParams,
): Promise<AxiosResponse<TopCVPaginatedResponse>> {
  const token = await getTopCVAccessToken();
  if (!token) {
    throw new Error("TopCV authentication unavailable");
  }

  const page = queryParams.page || 1;
  const per_page = queryParams.per_page || 15;
  const { keyword, city_id, province_ids, category_ids, category_id, level_ids, exp_id } =
    queryParams;

  // City mapping
  let finalCityId: string | undefined;
  if (city_id) {
    finalCityId = city_id;
  } else if (province_ids) {
    const provId = parseInt(province_ids, 10);
    const topCvCityId = MY_PROVINCE_ID_TO_TOPCV_ID[provId];
    if (topCvCityId) {
      finalCityId = topCvCityId.toString();
    }
  }

  // Category mapping
  let finalCategoryId: string | undefined = category_id;
  if (!finalCategoryId && category_ids) {
    const categoryIdsStr = category_ids.trim();
    if (categoryIdsStr) {
      const myCatIds = categoryIdsStr
        .split(",")
        .map((id) => parseInt(id.trim(), 10))
        .filter((id) => !isNaN(id));
      const firstId = myCatIds[0];
      if (firstId !== undefined) {
        const primaryCat = getPrimaryTopCVCategory(firstId);
        if (primaryCat) {
          finalCategoryId = primaryCat.id.toString();
        }
      }
    }
  }

  // Experience mapping
  let finalExpId: string | undefined;
  if (exp_id) {
    finalExpId = exp_id;
  } else if (level_ids) {
    const levelIdsStr = level_ids.trim();
    if (levelIdsStr) {
      const myLevelIds = levelIdsStr
        .split(",")
        .map((id) => parseInt(id.trim(), 10))
        .filter((id) => !isNaN(id));
      if (myLevelIds.length > 0) {
        const topcvExpIds = getTopCVExpIds(myLevelIds);
        const firstExpId = topcvExpIds[0];
        if (firstExpId !== undefined) {
          finalExpId = firstExpId.toString();
        }
      }
    }
  }

  const params: Record<string, string | number> = {
    page,
    per_page,
  };
  if (keyword) params.keyword = keyword;
  if (finalCityId) params.city_id = finalCityId;
  if (finalCategoryId) params.category_id = finalCategoryId;
  if (finalExpId) params.exp_id = finalExpId;

  try {
    return await axios.get<TopCVPaginatedResponse>(`${process.env.TOPCV_JOBS_URL}`, {
      params,
      headers: {
        ...TOPCV_BROWSER_HEADERS,
        Authorization: `Bearer ${token}`,
      },
      timeout: 5000,
    });
  } catch (error: unknown) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      invalidateTopCVToken();
    }
    throw error;
  }
}

export async function getTopCVTotal(params: {
  keyword?: string;
  city_id?: string;
  province_ids?: string;
  category_id?: string;
  level_ids?: string;
  exp_id?: string;
}): Promise<number> {
  const cacheKey = JSON.stringify(params);
  const cached = topCVTotalCache.get(cacheKey);

  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.total;
  }

  try {
    const response = await fetchTopCVJobs({
      ...params,
      page: 1,
      per_page: 5,
    });

    const total = response.data?.data?.total || 0;

    topCVTotalCache.set(cacheKey, { total, timestamp: Date.now() });

    if (topCVTotalCache.size > 100) {
      const now = Date.now();
      for (const [key, value] of topCVTotalCache.entries()) {
        if (now - value.timestamp > CACHE_TTL) {
          topCVTotalCache.delete(key);
        }
      }
    }

    return total;
  } catch (error: unknown) {
    logger.warn("Error fetching TopCV total", extractAxiosErrorMeta(error));
    return 0;
  }
}

export async function getTopCVwithOffset(
  offset: number,
  limit: number,
  page_size: number,
  queryParams: {
    keyword?: string;
    city_id?: string;
    province_ids?: string;
    category_id?: string;
    level_ids?: string;
    exp_id?: string;
  },
): Promise<TopCVJobRecord[]> {
  const TOPCV_PER_PAGE = page_size * 2;
  const result: TopCVJobRecord[] = [];
  let remaining = limit;

  let page = Math.floor(offset / TOPCV_PER_PAGE) + 1;
  let index = offset % TOPCV_PER_PAGE;

  while (remaining > 0) {
    try {
      const res = await fetchTopCVJobs({
        ...queryParams,
        page,
        per_page: TOPCV_PER_PAGE,
      });
      const data = res.data?.data?.data || [];

      if (!data.length) break;

      const slice = data.slice(index, index + remaining);
      result.push(...slice);

      remaining -= slice.length;
      page++;
      index = 0;
    } catch (error: unknown) {
      logger.warn("Error in getTopCVwithOffset", extractAxiosErrorMeta(error));
      break;
    }
  }

  return result;
}

export async function listTopCVJobs(req: Request, res: Response) {
  const page = Math.max(1, parseInt(getQueryString(req.query.page) ?? "1", 10) || 1);
  const per_page = Math.min(100, Math.max(1, parseInt(getQueryString(req.query.per_page) ?? "15", 10) || 15));

  try {
    const response = await fetchTopCVJobs({
      keyword: getQueryString(req.query.keyword),
      city_id: getQueryString(req.query.city_id),
      province_ids: getQueryString(req.query.province_ids),
      category_ids: getQueryString(req.query.category_ids),
      category_id: getQueryString(req.query.category_id),
      level_ids: getQueryString(req.query.level_ids),
      exp_id: getQueryString(req.query.exp_id),
      page,
      per_page,
    });

    const { data } = response;
    if (!data.success) {
      return res.status(200).json({
        success: true,
        data: [],
        warning: data.message || MessageUtil.get("TOPCV_SERVICE_UNAVAILABLE"),
        pagination: { total: 0, perPage: per_page, currentPage: page },
      });
    }

    return res.status(200).json({
      success: true,
      data: data.data?.data || [],
      pagination: {
        total: data.data?.total || 0,
        perPage: Number(data.data?.perPage) || per_page,
        currentPage: Number(data.data?.currentPage) || page,
      },
    });
  } catch (error: unknown) {
    logger.warn("TopCV list API unavailable", extractAxiosErrorMeta(error));
    return res.status(200).json({
      success: true,
      data: [],
      warning: MessageUtil.get("TOPCV_SERVICE_UNAVAILABLE"),
      pagination: {
        total: 0,
        perPage: per_page,
        currentPage: page,
      },
    });
  }
}

export async function getTopCVJobDetail(req: Request, res: Response) {
  const rawId = req.params.id;
  const id = Array.isArray(rawId) ? rawId[0] : rawId;

  try {
    const token = await getTopCVAccessToken();
    if (!token) {
      return res.status(503).json({
        success: false,
        message: MessageUtil.get("TOPCV_SERVICE_UNAVAILABLE"),
      });
    }

    const response = await axios.get<TopCVDetailResponse>(`${process.env.TOPCV_JOBS_URL}/${id}`, {
      headers: {
        ...TOPCV_BROWSER_HEADERS,
        Authorization: `Bearer ${token}`,
      },
      timeout: 5000,
    });

    const { data } = response;
    if (!data.success) {
      return res.status(502).json({
        success: false,
        message: data.message || "TopCV API error",
      });
    }

    return res.status(200).json({
      success: true,
      data: data.data,
    });
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 401) {
        invalidateTopCVToken();
      }
      if (error.code === "ECONNABORTED") {
        return res.status(504).json({
          success: false,
          message: MessageUtil.get("TOPCV_API_TIMEOUT"),
        });
      }
      if (error.response?.status === 404) {
        return res.status(404).json({
          success: false,
          message: MessageUtil.get("JOB_NOT_FOUND"),
        });
      }
    }

    logger.warn("TopCV API error in getTopCVJobDetail", extractAxiosErrorMeta(error));
    return res.status(502).json({
      success: false,
      message: MessageUtil.get("NETWORK_ERROR_OR_TOPCV_UNAVAILABLE"),
    });
  }
}

export async function getTopCVJobRecommend(req: Request, res: Response) {
  const email = getQueryString(req.query.email);
  if (!email) {
    return res.status(400).json({
      success: false,
      message: MessageUtil.get("MISSING_EMAIL_PARAMETER"),
    });
  }

  const page = Math.max(1, parseInt(getQueryString(req.query.page) ?? "1", 10) || 1);
  const per_page = Math.min(100, Math.max(1, parseInt(getQueryString(req.query.per_page) ?? "20", 10) || 20));
  const city_id = getQueryString(req.query.city_id);
  const province_id = getQueryString(req.query.province_id);

  let finalCityId: string | undefined;
  if (city_id) {
    finalCityId = city_id;
  } else if (province_id) {
    const provId = parseInt(province_id, 10);
    const topCvCityId = MY_PROVINCE_ID_TO_TOPCV_ID[provId];
    if (topCvCityId) {
      finalCityId = topCvCityId.toString();
    }
  }

  const params: Record<string, string | number> = { email, page, per_page };
  if (finalCityId) params.city_id = finalCityId;

  try {
    const token = await getTopCVAccessToken();
    if (!token) {
      return res.status(200).json({
        success: true,
        data: [],
        warning: MessageUtil.get("TOPCV_AUTHENTICATION_UNAVAILABLE"),
        pagination: { total: 0, perPage: per_page, currentPage: page },
      });
    }

    const response = await axios.get<TopCVPaginatedResponse>(
      `${process.env.TOPCV_JOBS_URL}/recommend`,
      {
        params,
        headers: {
          ...TOPCV_BROWSER_HEADERS,
          Authorization: `Bearer ${token}`,
        },
        timeout: 5000,
      },
    );

    const { data } = response;
    if (!data.success) {
      return res.status(200).json({
        success: true,
        data: [],
        warning: data.message || MessageUtil.get("TOPCV_SERVICE_UNAVAILABLE"),
        pagination: { total: 0, perPage: per_page, currentPage: page },
      });
    }

    return res.status(200).json({
      success: true,
      data: data.data?.data || [],
      pagination: {
        total: data.data?.total || 0,
        perPage: Number(data.data?.perPage) || per_page,
        currentPage: Number(data.data?.currentPage) || page,
      },
    });
  } catch (error: unknown) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      invalidateTopCVToken();
    }
    logger.warn("TopCV Recommend API unavailable", extractAxiosErrorMeta(error));
    return res.status(200).json({
      success: true,
      data: [],
      warning: MessageUtil.get("TOPCV_SERVICE_UNAVAILABLE"),
      pagination: { total: 0, perPage: per_page, currentPage: page },
    });
  }
}
