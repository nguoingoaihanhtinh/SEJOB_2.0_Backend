import { ApplicationStatus, LIST_EMPLOYER_ALLOWED_UPDATE_STATUS } from "@/types/common";
import { MessageUtil } from "@/utils/MessageUtil";

export interface EmployerStatusChange {
  status?: string | undefined;
  interview_time?: string | undefined;
  interview_location?: string | undefined;
  offered_salary?: string | undefined;
}

/**
 * Data a target status needs, whatever the current status:
 * Interview_Scheduled needs time + location, Offered needs a salary. Returns an error message or null.
 */
export function missingStatusDetails(change: EmployerStatusChange): string | null {
  if (change.status === ApplicationStatus.InterviewScheduled && (!change.interview_time || !change.interview_location)) {
    return MessageUtil.get("INTERVIEW_TIME_AND_INTERVIEW_LOCATION_ARE_REQUIRED");
  }
  if (change.status === ApplicationStatus.Offered && !change.offered_salary) {
    return MessageUtil.get("OFFERED_SALARY_IS_REQUIRED_FOR_OFFERED_STATUS");
  }
  return null;
}

/** Whether an employer may move an application from `fromStatus` to `toStatus`. */
export function isEmployerTransitionAllowed(fromStatus: string | null | undefined, toStatus: string): boolean {
  const allowed = LIST_EMPLOYER_ALLOWED_UPDATE_STATUS[fromStatus as ApplicationStatus] ?? [];
  return allowed.includes(toStatus as ApplicationStatus);
}

export function transitionNotAllowedMessage(fromStatus: string | null | undefined): string {
  const allowed = LIST_EMPLOYER_ALLOWED_UPDATE_STATUS[fromStatus as ApplicationStatus] ?? [];
  return `Invalid update status application, list allowed: ${allowed.join(",")}`;
}
