import { NotificationType } from "@/types/common";

const DEFAULT_FRONTEND_URL = "http://localhost:5173";

export const getFrontendUrl = (): string =>
  (process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL).trim().replace(/\/+$/, "");

const positiveId = (value: unknown): number | null => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

/**
 * Link for the "View on SEJobs" button of a notification email. Paths must match the FE routes:
 * - Student: /profile/job-invitation, /profile/my-jobs
 * - Employer (CompanyRoutes, mounted at /): /applicants/:id, /job?id=:id&tab=matching
 * Chat has no page of its own (it is a widget), so chat emails open the home page.
 */
export function buildNotificationActionUrl(
  type: string | null | undefined,
  data: unknown,
  frontendUrl: string = getFrontendUrl(),
): string {
  const payload = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;

  switch (type) {
    case NotificationType.JobInvitationReceived:
      return `${frontendUrl}/profile/job-invitation`;

    case NotificationType.JobInvitationResponded: {
      const jobId = positiveId(payload.job_id);
      return jobId ? `${frontendUrl}/job?id=${jobId}&tab=matching` : `${frontendUrl}/job-listing`;
    }

    // Sent to the employer when a student applies.
    case NotificationType.NewApplication: {
      const applicationId = positiveId(payload.application_id);
      return applicationId ? `${frontendUrl}/applicants/${applicationId}` : `${frontendUrl}/applicants`;
    }

    // Sent to the student when the employer changes the stage; students track applications in My Jobs.
    case NotificationType.ApplicationStatusUpdated:
      return `${frontendUrl}/profile/my-jobs`;

    default:
      return frontendUrl;
  }
}
