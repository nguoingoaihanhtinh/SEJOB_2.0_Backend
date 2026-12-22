import { canViewUser, userUpdateViolation } from "@/utils/access-rules";
import { normalizeSearchKeyword, normalizeTag, normalizeTags } from "@/utils/search-input";

describe("canViewUser", () => {
  it("lets staff see anyone and everyone see themselves", () => {
    expect(canViewUser({ requesterRole: "Admin", requesterId: 1, targetId: 9 })).toBe(true);
    expect(canViewUser({ requesterRole: "Manager", requesterId: 1, targetId: 9 })).toBe(true);
    expect(canViewUser({ requesterRole: "Student", requesterId: 9, targetId: 9 })).toBe(true);
  });

  it("stops students from reading other users", () => {
    expect(canViewUser({ requesterRole: "Student", requesterId: 1, targetId: 9 })).toBe(false);
  });

  it("lets employers see only applicants or invitees of their company", () => {
    expect(canViewUser({ requesterRole: "Employer", requesterId: 2, targetId: 9, hasCompanyRelation: true })).toBe(true);
    expect(canViewUser({ requesterRole: "Employer", requesterId: 2, targetId: 9, hasCompanyRelation: false })).toBe(false);
  });

  it("denies anonymous requests", () => {
    expect(canViewUser({ requesterRole: undefined, requesterId: undefined, targetId: 9 })).toBe(false);
  });
});

describe("userUpdateViolation", () => {
  it("blocks a student from editing someone else", () => {
    expect(userUpdateViolation({ requesterRole: "Student", requesterId: 1, targetId: 2, fields: ["first_name"] })).toBe(
      "NOT_OWNER",
    );
  });

  it("blocks a student from promoting or re-activating themselves", () => {
    expect(userUpdateViolation({ requesterRole: "Student", requesterId: 1, targetId: 1, fields: ["role"] })).toBe(
      "FORBIDDEN_FIELD",
    );
    expect(userUpdateViolation({ requesterRole: "Student", requesterId: 1, targetId: 1, fields: ["is_active"] })).toBe(
      "FORBIDDEN_FIELD",
    );
  });

  it("allows a student's own profile edits and any admin edit", () => {
    expect(
      userUpdateViolation({ requesterRole: "Student", requesterId: 1, targetId: 1, fields: ["first_name", "student_info"] }),
    ).toBeNull();
    expect(userUpdateViolation({ requesterRole: "Admin", requesterId: 1, targetId: 2, fields: ["role"] })).toBeNull();
  });
});

describe("search input", () => {
  it("removes PostgREST filter syntax from keywords", () => {
    expect(normalizeSearchKeyword("Nguyen Van A")).toBe("Nguyen Van A");
    expect(normalizeSearchKeyword("a%,email.eq.x)")).toBe("a email.eq.x");
    expect(normalizeSearchKeyword("  lots   of   space ")).toBe("lots of space");
    expect(normalizeSearchKeyword(42)).toBe("");
    expect(normalizeSearchKeyword("x".repeat(150))).toHaveLength(100);
  });

  it("normalises tags and keeps at most 10 unique ones", () => {
    expect(normalizeTag("  Strong React  ")).toBe("strong react");
    expect(normalizeTag("a,b")).toBe("a b");
    expect(normalizeTags(["React", "react", "", "  ", "Node"])).toEqual(["react", "node"]);
    expect(normalizeTags(Array.from({ length: 15 }, (_, i) => `tag ${i}`))).toHaveLength(10);
    expect(normalizeTags("not an array")).toEqual([]);
  });
});
