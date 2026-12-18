import { isMissingSchemaError } from "@/utils/db-errors";
import {
  isEmployerTransitionAllowed,
  missingStatusDetails,
} from "@/utils/application-status-rules";
import { bulkUpdateApplicationStatusSchema } from "@/dtos/user/BulkApplicationStatus.dto";
import { getDailyInvitationLimit } from "@/services/job_invitations.service";
import { hashIp, normalizeSessionKey } from "@/services/job_views.service";

describe("employer status rules", () => {
  it("follows LIST_EMPLOYER_ALLOWED_UPDATE_STATUS", () => {
    expect(isEmployerTransitionAllowed("Applied", "Shortlisted")).toBe(true);
    expect(isEmployerTransitionAllowed("Offered", "Shortlisted")).toBe(false);
    expect(isEmployerTransitionAllowed("Hired", "Rejected")).toBe(false);
    expect(isEmployerTransitionAllowed("Unknown", "Hired")).toBe(false);
    expect(isEmployerTransitionAllowed(null, "Hired")).toBe(false);
  });

  it("requires interview and offer details", () => {
    expect(missingStatusDetails({ status: "Interview_Scheduled", interview_time: "2026-01-01T09:00:00Z" })).not.toBeNull();
    expect(
      missingStatusDetails({ status: "Interview_Scheduled", interview_time: "2026-01-01T09:00:00Z", interview_location: "Room A" }),
    ).toBeNull();
    expect(missingStatusDetails({ status: "Offered" })).not.toBeNull();
    expect(missingStatusDetails({ status: "Offered", offered_salary: "15000000 VND" })).toBeNull();
    expect(missingStatusDetails({ status: "Shortlisted" })).toBeNull();
  });
});

describe("bulk status body", () => {
  it("accepts 1 to 50 unique ids", () => {
    expect(bulkUpdateApplicationStatusSchema.safeParse({ application_ids: [1, 2], status: "Shortlisted" }).success).toBe(true);
    expect(bulkUpdateApplicationStatusSchema.safeParse({ application_ids: [], status: "Shortlisted" }).success).toBe(false);
    expect(bulkUpdateApplicationStatusSchema.safeParse({ application_ids: [1, 1], status: "Shortlisted" }).success).toBe(false);
    const tooMany = Array.from({ length: 51 }, (_, i) => i + 1);
    expect(bulkUpdateApplicationStatusSchema.safeParse({ application_ids: tooMany, status: "Shortlisted" }).success).toBe(false);
    expect(bulkUpdateApplicationStatusSchema.safeParse({ application_ids: [1], status: "Promoted" }).success).toBe(false);
  });
});

describe("daily invitation limit", () => {
  it("reads a positive integer from env, else defaults to 30", () => {
    expect(getDailyInvitationLimit("10")).toBe(10);
    expect(getDailyInvitationLimit(undefined)).toBe(30);
    expect(getDailyInvitationLimit("0")).toBe(30);
    expect(getDailyInvitationLimit("-5")).toBe(30);
    expect(getDailyInvitationLimit("abc")).toBe(30);
    expect(getDailyInvitationLimit("2.5")).toBe(30);
  });
});

describe("job view helpers", () => {
  it("hashes IPs with a salt, never returning the IP", () => {
    const a = hashIp("203.0.113.7", "salt-1");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain("203.0.113.7");
    expect(hashIp("203.0.113.7", "salt-1")).toBe(a);
    expect(hashIp("203.0.113.7", "salt-2")).not.toBe(a);
  });

  it("accepts only short opaque session keys (they end up in a PostgREST filter)", () => {
    expect(normalizeSessionKey("abcDEF12_-")).toBe("abcDEF12_-");
    expect(normalizeSessionKey("short")).toBeNull();
    expect(normalizeSessionKey("a,b.eq.1)--------")).toBeNull();
    expect(normalizeSessionKey(123)).toBeNull();
    expect(normalizeSessionKey("x".repeat(65))).toBeNull();
  });
});

describe("isMissingSchemaError", () => {
  it("recognises missing column / table errors only", () => {
    expect(isMissingSchemaError({ code: "42703" })).toBe(true);
    expect(isMissingSchemaError({ code: "PGRST205" })).toBe(true);
    expect(isMissingSchemaError({ code: "23505" })).toBe(false);
    expect(isMissingSchemaError(new Error("boom"))).toBe(false);
    expect(isMissingSchemaError(null)).toBe(false);
  });
});
