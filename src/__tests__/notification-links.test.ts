import { buildNotificationActionUrl, getFrontendUrl } from "@/utils/notification-links";
import { NotificationType } from "@/types/common";

const FE = "https://sejobs.example";

describe("buildNotificationActionUrl", () => {
  it("reads FRONTEND_URL without a trailing slash", () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = "https://sejobs.example/";
    expect(getFrontendUrl()).toBe(FE);
    process.env.FRONTEND_URL = previous;
  });

  it("sends students to their invitations page", () => {
    expect(buildNotificationActionUrl(NotificationType.JobInvitationReceived, { job_id: 5 }, FE)).toBe(
      `${FE}/profile/job-invitation`,
    );
  });

  it("sends employers to the job's matching tab, or the job list without a job id", () => {
    expect(buildNotificationActionUrl(NotificationType.JobInvitationResponded, { job_id: 42 }, FE)).toBe(
      `${FE}/job?id=42&tab=matching`,
    );
    expect(buildNotificationActionUrl(NotificationType.JobInvitationResponded, {}, FE)).toBe(`${FE}/job-listing`);
  });

  it("opens the application for employers and My Jobs for students", () => {
    expect(buildNotificationActionUrl(NotificationType.NewApplication, { application_id: 7 }, FE)).toBe(
      `${FE}/applicants/7`,
    );
    expect(buildNotificationActionUrl(NotificationType.ApplicationStatusUpdated, { application_id: 7 }, FE)).toBe(
      `${FE}/profile/my-jobs`,
    );
  });

  it("never builds a path from an invalid id", () => {
    expect(buildNotificationActionUrl(NotificationType.NewApplication, { application_id: "1/../../x" }, FE)).toBe(
      `${FE}/applicants`,
    );
    expect(buildNotificationActionUrl(NotificationType.JobInvitationResponded, { job_id: -3 }, FE)).toBe(
      `${FE}/job-listing`,
    );
  });

  it("falls back to the home page (e.g. chat, which has no page)", () => {
    expect(buildNotificationActionUrl(NotificationType.NewChatMessage, null, FE)).toBe(FE);
  });
});
