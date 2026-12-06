import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import axios from "axios";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Book from "../src/modules/books/book.model.js";
import Donation from "../src/modules/donations/donation.model.js";
import Notification from "../src/modules/notifications/notification.model.js";
import Purchase from "../src/modules/purchases/purchase.model.js";
import { CategoryModel, SermonModel } from "../src/modules/sermon/sermon.model.js";
import { SubscriptionPlan } from "../src/modules/subscriptions/plan.model.js";
import Subscription from "../src/modules/subscriptions/subscription.model.js";
import { User } from "../src/modules/users/user.model.js";

const send = jest.fn(async ({ tokens }: { tokens: string[] }) => ({
  responses: tokens.map(() => ({ success: true })),
}));
jest.unstable_mockModule("firebase-admin/messaging", () => ({
  getMessaging: () => ({ sendEachForMulticast: send }),
}));
jest.unstable_mockModule("../src/config/firebase.js", () => ({ default: { auth: () => ({}) } }));

const {
  initializeBookPayment, initializeSubscriptionPayment, verifyBookPayment, verifySubscriptionPayment,
} = await import("../src/modules/payments/payment.service.js");
const { verifyDonationPayment } = await import("../src/modules/donations/donation.routes.js");
const { deliverNotifications, getNotificationInbox } = await import("../src/modules/notifications/notification.service.js");
const { queueExpiryReminders } = await import("../src/jobs/notifications.job.js");
const { SermonService } = await import("../src/modules/sermon/sermon.service.js");

const customer = { userId: "member", email: "member@example.test", firstName: "Church", lastName: "Member" };
const day = 86_400_000;
const amount = 125;
const models = [User, Book, Purchase, SubscriptionPlan, Subscription, Donation, Notification, SermonModel, CategoryModel];
const book = () => Book.create({
  title: "Test book", author: "Author", price: amount, coverImage: "cover.jpg",
  category: "Teaching", description: "Test description", fileUrl: "private:book.pdf",
});
const plan = () => SubscriptionPlan.create({
  name: "One month", slug: "one-month", price: amount, durationDays: 30,
});
const checkoutResponse = (tx_ref: string) => ({
  data: { data: { checkout_url: "https://checkout.example.test/" + tx_ref } },
});
const charge = (status: "success" | "failed") => jest.spyOn(axios, "get")
  .mockImplementation(async (url: string) => ({
    data: { data: { tx_ref: url.split("/").at(-1), status, amount, currency: "ETB", mode: "test" } },
  }));
const unpaid = { response: { status: 404, data: { message: "Payment not paid yet" } } };

let replica: MongoMemoryReplSet | undefined;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: "127.0.0.1" } });
  await mongoose.connect(replica.getUri("church_checkout_test"));
  await Promise.all(models.map((model) => model.init()));
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

beforeEach(async () => {
  process.env.BASE_URL = "https://church.example.test";
  process.env.CHAPA_SECRET = "CHASECK_TEST-fixture";
  await Promise.all(models.map((model) => model.deleteMany({})));
  await User.create([
    { firebaseUid: "member", username: "Member", email: customer.email, password: "fixture", phone_number: "123" },
    { firebaseUid: "other", username: "Other", email: "other@example.test", password: "fixture", phone_number: "456" },
  ]);
  send.mockImplementation(async ({ tokens }) => ({ responses: tokens.map(() => ({ success: true })) }));
});

describe("checkout and verified notifications", () => {
  it("reserves a book checkout during initialization, reuses it, and blocks future purchases", async () => {
    const item = await book();
    const input = { ...customer, bookId: item.id };
    let begin!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => { begin = resolve; });
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    const initialize = jest.spyOn(axios, "post").mockImplementation(async (_url, body) => {
      begin();
      await waiting;
      return checkoutResponse(body.tx_ref);
    });
    jest.spyOn(axios, "get").mockRejectedValue(unpaid);
    const first = initializeBookPayment(input);
    try {
      await Promise.race([started, first]);
      await expect(initializeBookPayment(input)).rejects.toMatchObject({ code: "CHECKOUT_IN_PROGRESS" });
    } finally {
      finish();
    }
    const url = await first;
    expect(await initializeBookPayment(input)).toBe(url);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(await Notification.countDocuments()).toBe(0);

    charge("success");
    const record = (await Purchase.findOne())!;
    await Promise.all([verifyBookPayment(record.paymentRef), verifyBookPayment(record.paymentRef)]);
    await expect(initializeBookPayment(input)).rejects.toMatchObject({ code: "BOOK_ALREADY_OWNED" });
    expect(await Purchase.countDocuments({ status: "completed" })).toBe(1);
    expect(await Notification.countDocuments({ type: "book", userId: "member" })).toBe(1);
  });

  it("blocks overlapping payments for the same plan and permits renewal after the paid period ends", async () => {
    const item = await plan();
    const input = { ...customer, planId: item.id };
    const initialize = jest.spyOn(axios, "post").mockImplementation(async (_url, body) => checkoutResponse(body.tx_ref));
    const paid = charge("success");
    await initializeSubscriptionPayment(input);
    const payment = (await Subscription.findOne())!;
    await Promise.all([verifySubscriptionPayment(payment.paymentRef), verifySubscriptionPayment(payment.paymentRef)]);
    await expect(initializeSubscriptionPayment(input)).rejects.toMatchObject({ code: "PLAN_ALREADY_SUBSCRIBED" });
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(await Notification.countDocuments({ type: "subscription", userId: "member" })).toBe(1);
    await Subscription.updateOne({ _id: payment._id }, { endDate: new Date(Date.now() - 1_000) });
    paid.mockRejectedValue(unpaid);
    await initializeSubscriptionPayment(input);
    expect(initialize).toHaveBeenCalledTimes(2);
  });

  it("records duplicate legacy charges for review without creating a second grant", async () => {
    const item = await book();
    const membership = await plan();
    await Purchase.create(["one", "two"].map((paymentRef) => ({
      paymentRef, amount, userId: "member", book: item._id,
    })));
    await Subscription.create(["first", "second"].map((paymentRef) => ({
      paymentRef, amount, userId: "member", plan: membership._id, durationDays: 30,
    })));
    charge("success");
    const results = await Promise.allSettled([
      verifyBookPayment("one"), verifyBookPayment("two"),
      verifySubscriptionPayment("first"), verifySubscriptionPayment("second"),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(await Purchase.countDocuments({ status: "completed" })).toBe(1);
    expect(await Purchase.countDocuments({ status: "duplicate", paidAt: { $exists: true } })).toBe(1);
    const access = (await Subscription.findOne({ status: "active" }))!;
    expect(access.endDate!.getTime() - access.startDate!.getTime()).toBe(30 * day);
    expect(await Subscription.countDocuments({ status: "duplicate", endDate: { $exists: false } })).toBe(1);
  });

  it("requires confirmation that a stale hosted checkout is closed before opening a replacement", async () => {
    const item = await book();
    await Purchase.create({
      userId: "member", book: item._id, amount, paymentRef: "old-checkout",
      checkoutState: "open", checkoutUrl: "https://checkout.example.test/old-checkout",
      createdAt: new Date(Date.now() - 2 * 60 * 60_000),
    });
    jest.spyOn(axios, "get").mockRejectedValue(unpaid);
    const cancel = jest.spyOn(axios, "put").mockRejectedValue(new Error("network timeout"));
    const initialize = jest.spyOn(axios, "post").mockImplementation(async (_url, body) => checkoutResponse(body.tx_ref));
    const input = { ...customer, bookId: item.id };
    await expect(initializeBookPayment(input)).rejects.toMatchObject({ code: "CHECKOUT_IN_PROGRESS" });
    expect(initialize).not.toHaveBeenCalled();

    cancel.mockResolvedValue({ data: { status: "success" } });
    await initializeBookPayment(input);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(await Purchase.findOne({ paymentRef: "old-checkout" }).select("+checkoutState").lean())
      .toMatchObject({ checkoutState: "closed" });
  });

  it("notifies for published teachings, confirmed donations, and upcoming expiry with an account-scoped inbox", async () => {
    await User.updateOne({ firebaseUid: "member" }, { fcm_tokens: ["member-device"] });
    await User.updateOne({ firebaseUid: "other" }, { fcm_tokens: ["other-device"] });
    const category = await CategoryModel.create({ name: "Prayer", imageUrl: "category.jpg" });
    await SermonService.create({
      title: "Community prayer", pastor_name: "Pastor", date: new Date().toISOString(),
      category: String(category.id), cover_image: "cover.jpg", is_premium: false,
    }, "https://church.example.test");

    const donation = await Donation.create({ userId: "member", amount, currency: "ETB", paymentRef: "gift" });
    jest.spyOn(axios, "get").mockRejectedValue(unpaid);
    await expect(verifyDonationPayment(donation.paymentRef)).rejects.toThrow();
    expect(await Notification.countDocuments({ type: "donation" })).toBe(0);
    charge("success");
    await Promise.all([verifyDonationPayment(donation.paymentRef), verifyDonationPayment(donation.paymentRef)]);
    const membership = await plan();
    await Subscription.create({
      userId: "member", plan: membership._id, amount, paymentRef: "ending",
      status: "active", startDate: new Date(Date.now() - 28 * day), endDate: new Date(Date.now() + 2 * day),
    });
    await queueExpiryReminders();
    await queueExpiryReminders();

    const memberInbox = await getNotificationInbox("member");
    expect(memberInbox.map(({ type }) => type).sort()).toEqual(["donation", "subscription", "teaching"]);
    expect((await getNotificationInbox("other")).map(({ type }) => type)).toEqual(["teaching"]);
    await deliverNotifications();
    await deliverNotifications();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      tokens: ["member-device"], data: expect.objectContaining({ type: "donation", userId: "member" }),
    }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      tokens: expect.arrayContaining(["member-device", "other-device"]),
      data: expect.objectContaining({ type: "teaching" }),
    }));
  });
});
