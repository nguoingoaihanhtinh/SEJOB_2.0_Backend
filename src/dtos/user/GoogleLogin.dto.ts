import { z } from "zod";

export const googleLoginSchema = z.object({
  credential: z.string().trim().min(1, "Google credential token is required"),
});

export type GoogleLoginDto = z.infer<typeof googleLoginSchema>;
