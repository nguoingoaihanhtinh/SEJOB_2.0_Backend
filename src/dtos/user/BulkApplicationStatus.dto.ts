import { z } from "zod";
import { ApplicationStatus } from "@/types/common";

export const MAX_BULK_APPLICATIONS = 50;

// PATCH /api/applications/company/bulk-status
export const bulkUpdateApplicationStatusSchema = z.object({
  application_ids: z
    .array(z.number().int().positive())
    .min(1, "application_ids must not be empty")
    .max(MAX_BULK_APPLICATIONS, `At most ${MAX_BULK_APPLICATIONS} applications per request`)
    .refine((ids) => new Set(ids).size === ids.length, "application_ids must not contain duplicates"),
  status: z.enum(Object.values(ApplicationStatus) as [ApplicationStatus, ...ApplicationStatus[]]),
  feedback: z.string().max(2000).optional(),
  interview_time: z.string().optional(),
  interview_location: z.string().max(500).optional(),
  offered_salary: z.string().max(100).optional(),
});

export type BulkUpdateApplicationStatusDTO = z.infer<typeof bulkUpdateApplicationStatusSchema>;
