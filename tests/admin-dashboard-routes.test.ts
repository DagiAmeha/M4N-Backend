import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import express from "express";
import request from "supertest";

let liveState: { youtubeVideoId: string; endsAt: Date | null } | null = null;

jest.unstable_mockModule("../src/modules/auth/auth.middleware.js", () => ({
  authMiddleware: (req: any, res: any, next: any) => {
    if (!req.headers.authorization) return res.sendStatus(401);
    req.userId = "admin-uid";
    next();
  },
}));
jest.unstable_mockModule("../src/middlewares/admin.middleware.js", () => ({
  adminOnly: (req: any, res: any, next: any) => {
    if (req.headers["x-test-admin"] !== "yes") return res.sendStatus(403);
    next();
  },
}));
jest.unstable_mockModule("../src/modules/live/live.model.js", () => ({
  default: {
    findOne: () => ({ lean: async () => liveState }),
    findOneAndUpdate: async (_filter: unknown, update: { youtubeVideoId: string; endsAt: Date | null }) => {
      liveState = update;
      return update;
    },
  },
}));
jest.unstable_mockModule("../src/modules/subscriptions/subscription.model.js", () => ({
  default: { aggregate: async () => [{ _id: 2, count: 2, amount: 300 }] },
}));
jest.unstable_mockModule("../src/modules/purchases/purchase.model.js", () => ({
  default: { aggregate: async () => [{ _id: 3, count: 1, amount: 100 }] },
}));
jest.unstable_mockModule("../src/modules/donations/donation.model.js", () => ({
  default: { aggregate: async () => [{ _id: 4, count: 3, amount: 50 }] },
}));

const { default: liveRoutes } = await import("../src/modules/live/live.routes.js");
const { default: dashboardRoutes } = await import("../src/modules/dashboard/dashboard.routes.js");
const app = express();
app.use(express.json());
app.use("/api/live", liveRoutes);
app.use("/api/dashboard", dashboardRoutes);

beforeEach(() => { liveState = null; });

describe("admin dashboard routes", () => {
  it("requires admin access, validates live inputs, and reflects start and stop", async () => {
    expect((await request(app).post("/api/live/start").send({})).status).toBe(401);
    expect((await request(app).post("/api/live/start").set("Authorization", "Bearer test").send({})).status).toBe(403);
    expect((await request(app).post("/api/live/start").set("Authorization", "Bearer test")
      .set("x-test-admin", "yes").send({ youtubeVideoId: "bad", durationMinutes: 10 })).status).toBe(400);
    const started = await request(app).post("/api/live/start").set("Authorization", "Bearer test")
      .set("x-test-admin", "yes").send({ youtubeVideoId: "HxIHvFpEXCQ", durationMinutes: 30 });
    expect(started.status).toBe(200);
    expect((await request(app).get("/api/live")).body.data.isLiveNow).toBe(true);
    expect((await request(app).post("/api/live/stop").set("Authorization", "Bearer test")
      .set("x-test-admin", "yes")).status).toBe(200);
    expect((await request(app).get("/api/live")).body.data.isLiveNow).toBe(false);
  });

  it("returns twelve months and totals for the selected year", async () => {
    const response = await request(app).get("/api/dashboard/graph?year=2026")
      .set("Authorization", "Bearer test").set("x-test-admin", "yes");
    expect(response.status).toBe(200);
    expect(response.body.data.year).toBe(2026);
    expect(response.body.data.months).toHaveLength(12);
    expect(response.body.data.series.subscriptions.counts[1]).toBe(2);
    expect(response.body.data.series.book_purchases.total_amount).toBe(100);
    expect(response.body.data.series.donations.total_count).toBe(3);
    expect((await request(app).get("/api/dashboard/graph?year=abc")
      .set("Authorization", "Bearer test").set("x-test-admin", "yes")).status).toBe(400);
  });
});
