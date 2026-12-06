import { z } from "zod";

export const STATS_PRESETS = ["7d", "30d", "90d", "1y", "all"] as const;
export const STATS_GROUP_BY = ["day", "week", "month"] as const;

export type StatsPreset = (typeof STATS_PRESETS)[number];
export type StatsGroupBy = (typeof STATS_GROUP_BY)[number];

export const advancedStatsQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "from must be in YYYY-MM-DD format").optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "to must be in YYYY-MM-DD format").optional(),
    preset: z.enum(STATS_PRESETS).optional(),
    job_id: z.coerce.number().int().positive("job_id must be a positive integer").optional(),
    group_by: z.enum(STATS_GROUP_BY).optional(),
  })
  .refine(
    (data) => {
      if (data.from && data.to) {
        return new Date(data.from) <= new Date(data.to);
      }
      return true;
    },
    { message: "from date must be earlier than or equal to to date", path: ["from"] },
  );

export type AdvancedStatsQueryDTO = z.infer<typeof advancedStatsQuerySchema>;
