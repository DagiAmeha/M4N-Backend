import { jest, beforeAll, afterAll, it, expect } from "@jest/globals";
import { mkdtemp, mkdir, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";

const uploadRoot = await mkdtemp(path.join(tmpdir(), "mfn-deletion-"));
process.env.UPLOAD_DIR = uploadRoot;
process.env.UPLOAD_PUBLIC_URL = "https://example.test/uploads";

const member = "member-to-delete";
const other = "another-member";
const verifyIdToken = async (token: string, checkRevoked: boolean) => {
  if (!checkRevoked || !["fresh-member", "old-member"].includes(token)) throw new Error("Invalid token");
  return {
    uid: member, email_verified: false,
    auth_time: Math.floor(Date.now() / 1000) - (token === "old-member" ? 3600 : 1),
  };
};
const deleteUser = jest.fn<(_uid: string) => Promise<void>>();
jest.unstable_mockModule("../src/config/firebase.js", () => ({
  default: { auth: () => ({ verifyIdToken, deleteUser }) },
}));

const { default: app } = await import("../src/app.js");
const { finishAccountDeletions } = await import("../src/modules/auth/account-deletion.service.js");
const { default: AccountDeletion } = await import("../src/modules/auth/account-deletion.model.js");
const { User } = await import("../src/modules/users/user.model.js");
const { Event } = await import("../src/modules/events/event.model.js");
const { EventRegistration } = await import("../src/modules/events/event.registration.model.js");
const { Testimony } = await import("../src/modules/testimonies/testimony.model.js");
const { default: Notification } = await import("../src/modules/notifications/notification.model.js");
const { default: Donation } = await import("../src/modules/donations/donation.model.js");
const { default: Purchase } = await import("../src/modules/purchases/purchase.model.js");
const { default: Subscription } = await import("../src/modules/subscriptions/subscription.model.js");
const { deletedPaymentAccount } = await import("../src/modules/users/user-lock.js");

let replica: MongoMemoryReplSet | undefined;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: "127.0.0.1" } });
  await mongoose.connect(replica.getUri("account_deletion_test"));
  await Promise.all([AccountDeletion, User, Event, EventRegistration, Testimony,
    Notification, Donation, Purchase, Subscription].map((model) => model.init()));
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
  if (path.dirname(uploadRoot) === path.resolve(tmpdir()) &&
      path.basename(uploadRoot).startsWith("mfn-deletion-")) {
    await rm(uploadRoot, { recursive: true, force: true });
  }
});

it("requires recent Firebase authentication and deletes only the authenticated member", async () => {
  await User.create([
    { firebaseUid: member, username: "Deleting member", email: "member@example.test", password: "password-a", phone_number: "+251910000001" },
    { firebaseUid: other, username: "Other member", email: "other@example.test", password: "password-b", phone_number: "+251910000002" },
  ]);
  const photo = "abcd1234-1111-1111-1111-123456789abc.jpg";
  const profileDir = path.join(uploadRoot, "public", "users", "profiles");
  await mkdir(profileDir, { recursive: true });
  const profileImage = path.join(profileDir, photo);
  await writeFile(profileImage, "test");
  await User.updateOne({ firebaseUid: member }, {
    profile_image: `https://example.test/uploads/users/profiles/${photo}`, fcm_tokens: ["test-device"],
  });
  const event = await Event.create({
    title: "Test event", description: "Test", date: "2026-12-20", time: "09:00",
    location: "Test location", registration_count: 2,
  });
  await EventRegistration.create([{ event_id: event._id, user_id: member }, { event_id: event._id, user_id: other }]);
  await Testimony.create({
    id: 32, title: "Test story", text_content: "Text", posted_by: "Staff",
    likes: [member, other], comments: [{ user_id: member, posted_by: "Test", text: "Legacy comment" }],
  });
  const publiclyVisible = await request(app).get("/api/testimonies/32");
  expect(publiclyVisible.body.data).toMatchObject({ like_count: 2, is_liked: false });
  expect(publiclyVisible.body.data).not.toHaveProperty("comments");
  expect(publiclyVisible.body.data).not.toHaveProperty("likes");
  const memberView = await request(app).get("/api/testimonies/32").set("Authorization", "Bearer fresh-member");
  expect(memberView.body.data.is_liked).toBe(true);
  const dates = { createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000),
    pushUntil: new Date(), nextAttemptAt: new Date() };
  await Notification.create({ _id: "receipt", userId: member, type: "donation", title: "Test", body: "Test", ...dates });
  await Donation.create({ userId: member, amount: 50, paymentRef: "donation-a", message: "private note", status: "completed" });
  await Purchase.create({ userId: member, book: new mongoose.Types.ObjectId(), amount: 50, paymentRef: "book-a", status: "completed" });
  await Subscription.create({ userId: member, plan: new mongoose.Types.ObjectId(), amount: 50, paymentRef: "plan-a", status: "pending" });

  expect((await request(app).delete("/api/auth/account")).status).toBe(401);
  expect((await request(app).delete("/api/auth/account").set("Authorization", "Bearer old-member")).status).toBe(403);
  expect(await User.exists({ firebaseUid: member })).toBeTruthy();

  const cleanupError = new Error("temporary Firebase failure");
  deleteUser.mockRejectedValueOnce(cleanupError).mockResolvedValue(undefined);
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = await request(app).delete("/api/auth/account")
      .set("Authorization", "Bearer fresh-member").send({ uid: other });
    expect(response.status).toBe(202);
    expect(await User.exists({ firebaseUid: member })).toBeNull();
    expect(await User.exists({ firebaseUid: other })).toBeTruthy();
    expect(await EventRegistration.find({ event_id: event._id }).distinct("user_id")).toEqual([other]);
    expect((await Event.findById(event._id))?.registration_count).toBe(1);
    const story = await Testimony.findOne({ id: 32 });
    expect(story?.likes).toEqual([other]);
    expect(story?.comments).toHaveLength(0);
    expect(await Notification.exists({ userId: member })).toBeNull();
    expect(await Donation.findOne({ paymentRef: "donation-a" }).lean()).toMatchObject({
      userId: deletedPaymentAccount, amount: 50, status: "completed",
    });
    expect((await Donation.findOne({ paymentRef: "donation-a" }).lean())?.message).toBeUndefined();
    expect((await Purchase.findOne({ paymentRef: "book-a" }))?.userId).toBe(deletedPaymentAccount);
    expect((await Subscription.findOne({ paymentRef: "plan-a" }))?.userId).toBe(deletedPaymentAccount);
    expect((await request(app).post("/api/testimonies/32/comment").send({ text: "New comment" })).status).toBe(404);

    expect(await AccountDeletion.exists({ _id: member })).toBeTruthy();
    await AccountDeletion.updateOne({ _id: member }, { nextAttemptAt: new Date(0) });
    await finishAccountDeletions(member);
    expect(deleteUser).toHaveBeenCalledWith(member);
    expect(deleteUser).not.toHaveBeenCalledWith(other);
    expect(await AccountDeletion.exists({ _id: member })).toBeNull();
    await expect(access(profileImage)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    log.mockRestore();
  }
}, 20_000);
