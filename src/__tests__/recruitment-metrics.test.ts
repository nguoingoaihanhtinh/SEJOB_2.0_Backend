import {
  averageTimeToHireHours,
  buildCumulativeFunnel,
  firstHiredOrOfferedAt,
  furthestStageIndex,
  groupHistoryByApplication,
  ratePercent,
  StatusHistoryRow,
} from "@/services/stats/recruitment-metrics";

const h = (application_id: number, status: string, created_at: string): StatusHistoryRow => ({
  application_id,
  status,
  created_at,
});

describe("furthestStageIndex", () => {
  it("is 0 (Applied) for a new application", () => {
    expect(furthestStageIndex({ id: 1, status: "Applied" })).toBe(0);
  });

  it("uses the history when the current status went backwards or ended in Rejected", () => {
    const history = [h(1, "Shortlisted", "2026-01-02"), h(1, "Interview_Scheduled", "2026-01-03")];
    expect(furthestStageIndex({ id: 1, status: "Rejected" }, history)).toBe(3);
  });

  it("ignores statuses that are not stages", () => {
    expect(furthestStageIndex({ id: 1, status: "Cancelled" }, [h(1, "Cancelled", "2026-01-02")])).toBe(0);
  });
});

describe("buildCumulativeFunnel", () => {
  it("counts every application in each stage it reached or passed", () => {
    const apps = [
      { id: 1, status: "Applied" },
      { id: 2, status: "Shortlisted" },
      { id: 3, status: "Rejected" }, // was interviewed before being rejected
      { id: 4, status: "Hired" }, // hired straight away: still counts for the earlier stages
    ];
    const history = groupHistoryByApplication([
      h(3, "Shortlisted", "2026-01-02"),
      h(3, "Interview_Scheduled", "2026-01-03"),
      h(3, "Rejected", "2026-01-04"),
      h(4, "Hired", "2026-01-05"),
    ]);

    const funnel = buildCumulativeFunnel(apps, history);
    const counts = Object.fromEntries(funnel.map((f) => [f.status, f.count]));

    expect(counts).toEqual({
      Applied: 4,
      Viewed: 3,
      Shortlisted: 3,
      Interview_Scheduled: 2,
      Offered: 1,
      Hired: 1,
    });
    expect(funnel[0]).toMatchObject({ percentage: 100, conversionFromPrevious: null });
    expect(funnel[1]).toMatchObject({ percentage: 75, conversionFromPrevious: 75 });
    expect(funnel[3]).toMatchObject({ conversionFromPrevious: 66.67 });
  });

  it("is all zeros, without NaN, when there are no applications", () => {
    const funnel = buildCumulativeFunnel([], new Map());
    expect(funnel.every((f) => f.count === 0 && f.percentage === 0)).toBe(true);
    expect(funnel[1]?.conversionFromPrevious).toBeNull();
  });
});

describe("time to hire", () => {
  it("takes the first Offered/Hired change", () => {
    const history = [h(1, "Hired", "2026-01-05T00:00:00Z"), h(1, "Offered", "2026-01-03T00:00:00Z")];
    expect(firstHiredOrOfferedAt(history)).toBe(Date.parse("2026-01-03T00:00:00Z"));
  });

  it("averages hours from applying to the first offer, skipping applications without one", () => {
    const apps = [
      { id: 1, status: "Hired", created_at: "2026-01-01T00:00:00Z" },
      { id: 2, status: "Offered", created_at: "2026-01-01T00:00:00Z" },
      { id: 3, status: "Hired", created_at: "2026-01-01T00:00:00Z" }, // legacy: no history row, left out
    ];
    const history = groupHistoryByApplication([
      h(1, "Offered", "2026-01-02T00:00:00Z"), // 24 h
      h(2, "Offered", "2026-01-03T00:00:00Z"), // 48 h
    ]);
    expect(averageTimeToHireHours(apps, history)).toBe(36);
  });

  it("is null when nobody was offered or hired", () => {
    expect(averageTimeToHireHours([{ id: 1, status: "Applied", created_at: "2026-01-01" }], new Map())).toBeNull();
  });
});

describe("ratePercent", () => {
  it("returns null instead of dividing by zero", () => {
    expect(ratePercent(3, 0)).toBeNull();
    expect(ratePercent(1, 3)).toBe(33.33);
  });
});
