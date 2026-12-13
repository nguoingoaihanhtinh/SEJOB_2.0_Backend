import { z } from "zod";

export const STATS_PRESETS = ["7d", "30d", "90d", "1y", "all"] as const;
export const STATS_GROUP_BY = ["day", "week", "month"] as const;

export type StatsPreset = (typeof STATS_PRESETS)[number];
export type StatsGroupBy = (typeof STATS_GROUP_BY)[number];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export const advancedStatsQuerySchema = z
  .object({
    from: z
      .string()
      .regex(DATE_PATTERN, "from must be in YYYY-MM-DD format")
      .refine(isValidCalendarDate, "from must be a valid calendar date in YYYY-MM-DD format")
      .optional(),
    to: z
      .string()
      .regex(DATE_PATTERN, "to must be in YYYY-MM-DD format")
      .refine(isValidCalendarDate, "to must be a valid calendar date in YYYY-MM-DD format")
      .optional(),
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
  )
  .refine(
    (data) => {
      if (data.from && !data.to) {
        return new Date(`${data.from}T00:00:00.000Z`).getTime() <= Date.now();
      }
      return true;
    },
    { message: "from date cannot be in the future when to date is omitted", path: ["from"] },
  );

export type AdvancedStatsQueryDTO = z.infer<typeof advancedStatsQuerySchema>;
