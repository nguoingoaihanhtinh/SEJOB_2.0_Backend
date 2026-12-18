import { ApplicationStatus } from "@/types/common";

/** Hiring stages in order. Rejected / Cancelled are outcomes, not stages, so they are not in the funnel. */
export const FUNNEL_STAGES: ApplicationStatus[] = [
  ApplicationStatus.Applied,
  ApplicationStatus.Viewed,
  ApplicationStatus.Shortlisted,
  ApplicationStatus.InterviewScheduled,
  ApplicationStatus.Offered,
  ApplicationStatus.Hired,
];

const STAGE_INDEX = new Map<string, number>(FUNNEL_STAGES.map((s, i) => [s, i]));

export interface StatusHistoryRow {
  application_id: number;
  status: string;
  created_at: string | null;
}

export interface FunnelApplication {
  id: number;
  status: string | null;
  created_at?: string | null;
}

export interface CumulativeFunnelItem {
  status: ApplicationStatus;
  /** Applications that reached this stage at some point (or a later one). */
  count: number;
  /** count / all applications, in %. */
  percentage: number;
  /** count / count of the previous stage, in % (null for the first stage). */
  conversionFromPrevious: number | null;
}

export const roundToTwo = (value: number): number => Number(value.toFixed(2));

/** part / whole in %, or null when whole is 0. */
export const ratePercent = (part: number, whole: number): number | null =>
  whole > 0 ? roundToTwo((part / whole) * 100) : null;

export function groupHistoryByApplication(rows: StatusHistoryRow[]): Map<number, StatusHistoryRow[]> {
  const map = new Map<number, StatusHistoryRow[]>();
  for (const row of rows) {
    const list = map.get(row.application_id) ?? [];
    list.push(row);
    map.set(row.application_id, list);
  }
  return map;
}

/**
 * Furthest stage an application ever reached, from its current status and its status history.
 * Reaching a stage implies the earlier ones (an application hired straight from "Applied" still counts as
 * having passed through the stages before Hired), which is how a hiring funnel is read.
 */
export function furthestStageIndex(application: FunnelApplication, history: StatusHistoryRow[] = []): number {
  let furthest = 0; // every application is at least "Applied"
  for (const status of [application.status, ...history.map((h) => h.status)]) {
    const index = status ? STAGE_INDEX.get(status) : undefined;
    if (index !== undefined && index > furthest) furthest = index;
  }
  return furthest;
}

export function buildCumulativeFunnel(
  applications: FunnelApplication[],
  historyByApp: Map<number, StatusHistoryRow[]>,
): CumulativeFunnelItem[] {
  const reached = new Array<number>(FUNNEL_STAGES.length).fill(0);
  for (const app of applications) {
    const furthest = furthestStageIndex(app, historyByApp.get(app.id));
    for (let i = 0; i <= furthest; i++) reached[i] = (reached[i] ?? 0) + 1;
  }

  const total = applications.length;
  return FUNNEL_STAGES.map((status, i) => {
    const count = reached[i] ?? 0;
    return {
      status,
      count,
      percentage: ratePercent(count, total) ?? 0,
      conversionFromPrevious: i === 0 ? null : ratePercent(count, reached[i - 1] ?? 0),
    };
  });
}

const HIRED_OR_OFFERED = new Set<string>([ApplicationStatus.Hired, ApplicationStatus.Offered]);

/** When the application first became Offered or Hired, from the status history (null if it never did). */
export function firstHiredOrOfferedAt(history: StatusHistoryRow[] = []): number | null {
  let first: number | null = null;
  for (const row of history) {
    if (!HIRED_OR_OFFERED.has(row.status) || !row.created_at) continue;
    const ms = Date.parse(row.created_at);
    if (!Number.isNaN(ms) && (first === null || ms < first)) first = ms;
  }
  return first;
}

/**
 * Average hours from applying to the first Offered/Hired status change.
 * Applications without a recorded Offered/Hired change are left out (no guessing from updated_at).
 */
export function averageTimeToHireHours(
  applications: FunnelApplication[],
  historyByApp: Map<number, StatusHistoryRow[]>,
): number | null {
  const durations: number[] = [];
  for (const app of applications) {
    if (!app.created_at) continue;
    const createdMs = Date.parse(app.created_at);
    const hiredMs = firstHiredOrOfferedAt(historyByApp.get(app.id));
    if (Number.isNaN(createdMs) || hiredMs === null || hiredMs < createdMs) continue;
    durations.push((hiredMs - createdMs) / (60 * 60 * 1000));
  }
  return durations.length ? roundToTwo(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
}
