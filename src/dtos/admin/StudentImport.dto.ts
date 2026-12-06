import { z } from "zod";

export const UIT_STUDENT_EMAIL_DOMAIN = "@gm.uit.edu.vn";

export const importStudentRowSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Invalid email format")
    .refine((val) => val.endsWith(UIT_STUDENT_EMAIL_DOMAIN), {
      message: `Email must end with ${UIT_STUDENT_EMAIL_DOMAIN}`,
    }),
  first_name: z.string().trim().min(1, "first_name is required"),
  last_name: z.string().trim().min(1, "last_name is required"),
  phone_number: z.string().trim().optional(),
  location: z.string().trim().optional(),
  skills: z.string().trim().optional(),
});

export const importStudentsQuerySchema = z.object({
  format: z.enum(["json", "xlsx"]).optional().default("json"),
});

export type ImportStudentRowDTO = z.infer<typeof importStudentRowSchema>;
export type ImportStudentsQueryDTO = z.infer<typeof importStudentsQuerySchema>;
