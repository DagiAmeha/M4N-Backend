import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";

const jwtSecret = "test-dashboard-secret";
const accounts = new Map([
  ["phone-token", { uid: "member", email_verified: true }],
  ["web-token", { uid: "member", email_verified: true }],
  ["other-token", { uid: "another-member", email_verified: true }],
  ["unverified-token", { uid: "unverified-member", email_verified: false }],
]);
const revokedUsers = new Set<string>();
const verifyIdToken = jest.fn<(token: string, checkRevoked: boolean) => Promise<unknown>>();
const revokeRefreshTokens = jest.fn<(uid: string) => Promise<void>>();
const updateOne = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.unstable_mockModule("../src/config/env.js", () => ({ ENV: { JWT_SECRET: jwtSecret } }));
jest.unstable_mockModule("../src/config/firebase.js", () => ({
  default: { auth: () => ({ verifyIdToken, revokeRefreshTokens }) },
}));
jest.unstable_mockModule("../src/modules/users/user.model.js", () => ({ User: { updateOne } }));

const { default: authRoutes } = await import("../src/modules/auth/auth.routes.js");
const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);

const checkSession = (token: string) =>
  request(app).get("/api/auth/session").set("Authorization", `Bearer ${token}`);

const logout = (token: string) =>
  request(app).post("/api/auth/logout").set("Authorization", `Bearer ${token}`);

beforeEach(() => {
  revokedUsers.clear();
  verifyIdToken.mockImplementation(async (token, checkRevoked) => {
    const account = accounts.get(token);
    if (!account) throw new Error("Invalid test token");
    if (checkRevoked && revokedUsers.has(account.uid)) {
      throw Object.assign(new Error("Revoked"), { code: "auth/id-token-revoked" });
    }
    return account;
  });
  revokeRefreshTokens.mockImplementation(async (uid) => {
    revokedUsers.add(uid);
  });
  updateOne.mockResolvedValue({ modifiedCount: 1 });
});

describe("account sign-out", () => {
  it("revokes both sessions for the token's account and leaves other accounts signed in", async () => {
    expect((await checkSession("phone-token")).status).toBe(204);
    expect((await checkSession("web-token")).status).toBe(204);

    expect((await logout("phone-token").send({ uid: "another-member" })).status).toBe(204);
    expect(revokeRefreshTokens).toHaveBeenCalledWith("member");
    expect(updateOne).toHaveBeenCalledWith(
      { firebaseUid: "member" },
      { $set: { fcm_tokens: [] } },
    );

    for (const token of ["phone-token", "web-token"]) {
      const result = await checkSession(token);
      expect(result.status).toBe(401);
      expect(result.body.code).toBe("SESSION_REVOKED");
    }
    expect((await checkSession("other-token")).status).toBe(204);
  });

  it("requires a verified Firebase session for coordinated sign-out", async () => {
    const dashboardToken = jwt.sign({ userId: "member", role: "admin" }, jwtSecret);
    expect((await request(app).post("/api/auth/logout")).status).toBe(401);
    expect((await logout(dashboardToken)).status).toBe(403);
    expect((await logout("unverified-token")).status).toBe(403);
    expect(revokeRefreshTokens).not.toHaveBeenCalled();
  });

  it("reports a revocation failure without clearing device registrations", async () => {
    revokeRefreshTokens.mockRejectedValueOnce(new Error("Firebase unavailable"));
    expect((await logout("web-token")).status).toBe(503);
    expect(updateOne).not.toHaveBeenCalled();
    expect((await checkSession("phone-token")).status).toBe(204);
  });
});
