import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import express from "express";
import request from "supertest";

const validPlanId = "507f1f77bcf86cd799439011";
const validUserId = "507f191e810c19729de860ea";

const updatePlanMock = jest.fn(async () => ({ _id: validPlanId, name: "Annual" }));
const archivePlanMock = jest.fn(async () => ({ _id: validPlanId, status: "inactive" }));
const createPlanMock = jest.fn(async () => ({ _id: validPlanId, name: "Monthly" }));
const deleteFirebaseUserMock = jest.fn(async () => undefined);
const deleteLocalUserMock = jest.fn(async () => ({ deletedCount: 1 }));
let targetUser: { _id: string; firebaseUid: string; username: string } | null = null;
const findUserByIdMock = jest.fn(() => ({ select: async () => targetUser }));

jest.unstable_mockModule("../src/modules/auth/auth.middleware.js", () => ({
  authMiddleware: (req: any, res: any, next: any) => {
    if (!req.headers.authorization) return res.sendStatus(401);
    req.userId = req.headers["x-test-user"] || "admin-uid";
    next();
  },
}));

jest.unstable_mockModule("../src/middlewares/admin.middleware.js", () => ({
  adminOnly: (req: any, res: any, next: any) => {
    if (req.headers["x-test-admin"] !== "yes") return res.sendStatus(403);
    next();
  },
}));

jest.unstable_mockModule("../src/modules/subscriptions/subscription.service.js", () => ({
  createPlan: createPlanMock,
  updatePlan: updatePlanMock,
  archivePlan: archivePlanMock,
  getActivePlans: jest.fn(async () => []),
  getUserActiveSubscription: jest.fn(async () => null),
  cancelSubscription: jest.fn(async () => null),
  hasActiveSubscription: jest.fn(async () => false),
}));

jest.unstable_mockModule("../src/modules/subscriptions/subscription.model.js", () => ({
  default: {
    find: jest.fn(),
    countDocuments: jest.fn(),
  },
}));

jest.unstable_mockModule("../src/modules/users/user.model.js", () => ({
  User: {
    findById: findUserByIdMock,
    deleteOne: deleteLocalUserMock,
    find: jest.fn(),
    findOne: jest.fn(),
    countDocuments: jest.fn(),
  },
}));

jest.unstable_mockModule("../src/config/firebase.js", () => ({
  default: {
    auth: () => ({
      deleteUser: deleteFirebaseUserMock,
      verifyIdToken: jest.fn(),
    }),
  },
}));

jest.unstable_mockModule("../src/middlewares/upload.js", () => ({
  upload: { single: () => (_req: any, _res: any, next: any) => next() },
  uploadedMediaUrl: jest.fn(),
  localProfileImageName: jest.fn(),
  profileImagePath: jest.fn(),
}));

jest.unstable_mockModule("../src/modules/events/event.service.js", () => ({
  EventService: { getMyEvents: jest.fn(async () => []) },
}));

jest.unstable_mockModule("../src/modules/donations/donation.model.js", () => ({
  default: { aggregate: jest.fn(async () => []) },
}));

jest.unstable_mockModule("../src/modules/payments/payment.controller.js", () => ({
  initializeSubscriptionPaymentController: (_req: any, res: any) => res.sendStatus(200),
}));

const { default: subscriptionRoutes } = await import(
  "../src/modules/subscriptions/subscription.routes.js"
);
const { default: authRoutes } = await import("../src/modules/auth/auth.routes.js");

const app = express();
app.use(express.json());
app.use("/api/subscription", subscriptionRoutes);
app.use("/api/auth", authRoutes);

beforeEach(() => {
  jest.clearAllMocks();
  targetUser = { _id: validUserId, firebaseUid: "member-uid", username: "Member" };
  findUserByIdMock.mockImplementation(() => ({ select: async () => targetUser }));
  deleteFirebaseUserMock.mockResolvedValue(undefined);
  deleteLocalUserMock.mockResolvedValue({ deletedCount: 1 });
  updatePlanMock.mockResolvedValue({ _id: validPlanId, name: "Annual" });
  archivePlanMock.mockResolvedValue({ _id: validPlanId, status: "inactive" });
});

describe("subscription plan management", () => {
  it("guards plan changes and validates update fields", async () => {
    expect((await request(app).put(`/api/subscription/plans/${validPlanId}`).send({})).status)
      .toBe(401);
    expect((await request(app).put(`/api/subscription/plans/${validPlanId}`)
      .set("Authorization", "Bearer test").send({})).status).toBe(403);

    const invalid = await request(app).put(`/api/subscription/plans/${validPlanId}`)
      .set("Authorization", "Bearer test").set("x-test-admin", "yes")
      .send({ name: "Monthly", price: 0, durationDays: 30 });
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toBe("Enter a price above 0.");
    expect(updatePlanMock).not.toHaveBeenCalled();
  });

  it("updates and removes a plan from sale", async () => {
    const payload = { name: " Annual ", price: 1200, durationDays: 365, description: " Full access " };
    const updated = await request(app).put(`/api/subscription/plans/${validPlanId}`)
      .set("Authorization", "Bearer test").set("x-test-admin", "yes").send(payload);
    expect(updated.status).toBe(200);
    expect(updatePlanMock).toHaveBeenCalledWith(validPlanId, {
      name: "Annual",
      price: 1200,
      durationDays: 365,
      description: "Full access",
    });

    const deleted = await request(app).delete(`/api/subscription/plans/${validPlanId}`)
      .set("Authorization", "Bearer test").set("x-test-admin", "yes");
    expect(deleted.status).toBe(200);
    expect(archivePlanMock).toHaveBeenCalledWith(validPlanId);
  });
});

describe("user deletion", () => {
  it("prevents an administrator from deleting their own account", async () => {
    const response = await request(app).delete(`/api/auth/users/${validUserId}`)
      .set("Authorization", "Bearer test").set("x-test-admin", "yes")
      .set("x-test-user", "member-uid");
    expect(response.status).toBe(409);
    expect(deleteFirebaseUserMock).not.toHaveBeenCalled();
    expect(deleteLocalUserMock).not.toHaveBeenCalled();
  });

  it("removes the Firebase identity and local profile", async () => {
    const response = await request(app).delete(`/api/auth/users/${validUserId}`)
      .set("Authorization", "Bearer test").set("x-test-admin", "yes");
    expect(response.status).toBe(200);
    expect(deleteFirebaseUserMock).toHaveBeenCalledWith("member-uid");
    expect(deleteLocalUserMock).toHaveBeenCalledWith({ _id: validUserId });
  });
});
