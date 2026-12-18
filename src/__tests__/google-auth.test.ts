import { TokenPayload } from "google-auth-library";
import { assertSchoolAccount } from "@/utils/google-auth";
import { ForbiddenError } from "@/utils/errors";

const payload = (overrides: Partial<TokenPayload> = {}): TokenPayload => ({
  iss: "https://accounts.google.com",
  aud: "test-client-id.apps.googleusercontent.com",
  sub: "1234567890",
  iat: 0,
  exp: 0,
  email: "22520001@gm.uit.edu.vn",
  email_verified: true,
  hd: "gm.uit.edu.vn",
  given_name: "An",
  family_name: "Nguyen Van",
  picture: "https://example.com/a.png",
  ...overrides,
});

describe("assertSchoolAccount", () => {
  it("accepts a verified school Workspace account and maps the profile", () => {
    expect(assertSchoolAccount(payload())).toEqual({
      email: "22520001@gm.uit.edu.vn",
      firstName: "An",
      lastName: "Nguyen Van",
      avatar: "https://example.com/a.png",
    });
  });

  it("normalises the email case", () => {
    expect(assertSchoolAccount(payload({ email: "22520001@GM.UIT.EDU.VN", hd: "GM.UIT.EDU.VN" })).email).toBe(
      "22520001@gm.uit.edu.vn",
    );
  });

  it("rejects an unverified email", () => {
    expect(() => assertSchoolAccount(payload({ email_verified: false }))).toThrow(ForbiddenError);
  });

  it("rejects a personal Gmail account (no hd)", () => {
    const gmail = payload({ email: "someone@gmail.com" });
    delete gmail.hd;
    expect(() => assertSchoolAccount(gmail)).toThrow(ForbiddenError);
  });

  it("rejects a school-looking email when hd is another domain", () => {
    expect(() => assertSchoolAccount(payload({ hd: "uit.edu.vn" }))).toThrow(ForbiddenError);
  });

  it("rejects a lookalike domain", () => {
    expect(() =>
      assertSchoolAccount(payload({ email: "x@evilgm.uit.edu.vn.attacker.com", hd: "gm.uit.edu.vn" })),
    ).toThrow(ForbiddenError);
  });

  it("falls back to the email name when Google sends no given name", () => {
    const noNames = payload();
    delete noNames.given_name;
    delete noNames.family_name;
    expect(assertSchoolAccount(noNames)).toMatchObject({ firstName: "22520001", lastName: "" });
  });
});
