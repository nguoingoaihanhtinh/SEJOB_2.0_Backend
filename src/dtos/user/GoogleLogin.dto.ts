import { z } from "zod";

// `credential` is the Google ID token (JWT) returned by Google Identity Services on the FE.
export const googleLoginSchema = z.object({
  credential: z.string().trim().min(20, "credential is required").max(8192, "credential is too long"),
});

export type GoogleLoginDto = z.infer<typeof googleLoginSchema>;
