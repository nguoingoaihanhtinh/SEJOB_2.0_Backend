import { InvitationStatus } from "@/types/common";
import { z } from "zod";

export const createInvitationSchema = z.object({
  job_id: z.number().int().positive("job_id must be a positive integer"),
  student_user_id: z.number().int().positive("student_user_id must be a positive integer"),
  message: z.string().trim().max(1000, "Message must not exceed 1000 characters").optional(),
});

export const respondInvitationSchema = z.object({
  status: z.enum([InvitationStatus.Accepted, InvitationStatus.Declined]),
});

export const queryInvitationSchema = z.object({
  job_id: z.coerce.number().int().positive().optional(),
  status: z.nativeEnum(InvitationStatus).optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
  order: z.enum(["asc", "desc"]).optional().default("desc"),
});

export type CreateInvitationDTO = z.infer<typeof createInvitationSchema>;
export type RespondInvitationDTO = z.infer<typeof respondInvitationSchema>;
export type QueryInvitationDTO = z.infer<typeof queryInvitationSchema>;
