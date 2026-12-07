import mongoose from "mongoose";
import Purchase from "../purchases/purchase.model.js";
import Book from "../books/book.model.js";
import { SubscriptionPlan } from "../subscriptions/plan.model.js";
import Subscription from "../subscriptions/subscription.model.js";
import { eligibleSubscriptionStatuses, SubscriptionStatus } from "../subscriptions/subscription.types.js";
import { User } from "../users/user.model.js";
import { enqueueNotification } from "../notifications/notification.service.js";
import { PaymentVerificationError, readChapaPaymentStatus } from "./chapa-verification.js";
import { CheckoutConflict, startCheckout } from "./checkout.service.js";
import { deletedPaymentAccount, lockUserAccount } from "../users/user-lock.js";
import { PaymentPendingError } from "./payment-result.js";

const unsettledPurchases = ["pending", "failed", "abandoned"] as const;
const unsettledSubscriptions = [
  SubscriptionStatus.PENDING, SubscriptionStatus.FAILED, SubscriptionStatus.ABANDONED, "PENDING", "FAILED",
] as const;

function paymentNeedsReview(): never {
  throw new PaymentPendingError("Payment received and awaiting review");
}

const paidSubscriptionPeriod = () => ({
  status: { $in: eligibleSubscriptionStatuses },
  endDate: { $gt: new Date() },
});

export const initializeBookPayment = async (paymentData: {
  email: string;
  firstName: string;
  lastName: string;
  userId: string;
  bookId: string | string[];
}) => {
  const bookId = Array.isArray(paymentData.bookId) ? paymentData.bookId[0] : paymentData.bookId;
  if (!mongoose.isObjectIdOrHexString(bookId)) throw new Error("Invalid book ID");

  const book = await Book.findById(bookId);
  if (!book || book.isActive === false) throw new Error("Book not found");
  const amount = Number(book.price);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Invalid book price");

  const scope = { userId: paymentData.userId, book: book._id };
  return startCheckout(Purchase, {
    customer: paymentData, kind: "book", scope,
    owned: () => ({ status: "completed" as const }),
    conflict: new CheckoutConflict("BOOK_ALREADY_OWNED", "You already own this book."),
    amount, currency: "ETB",
    reserve: (paymentRef, session) => Purchase.create([{
      ...scope, amount, status: "pending", bookTitle: book.title, bookCover: book.coverImage,
      paymentRef, checkoutState: "initializing",
    }], { session }),
    verify: verifyBookPayment,
  });
};

export const verifyBookPayment = async (reference: string) => {
  const purchase = await Purchase.findOne({ paymentRef: reference });
  if (!purchase) throw new PaymentVerificationError("Purchase not found");
  if (purchase.status === "completed") return true;
  if (purchase.status === "duplicate") paymentNeedsReview();

  const state = await readChapaPaymentStatus(reference, purchase.amount, "ETB");
  if (state !== "success") {
    await Purchase.updateOne(
      { _id: purchase._id, status: { $in: unsettledPurchases } },
      state === "cancelled" ? { status: "abandoned", checkoutState: "closed", $unset: { checkoutUrl: 1 } }
        : { status: "failed" },
    );
    return Boolean(await Purchase.exists({ _id: purchase._id, status: "completed" }));
  }

  const result = await Purchase.db.transaction(async (session) => {
    const current = await Purchase.findById(purchase._id).session(session);
    if (!current) throw new PaymentVerificationError("Purchase not found");
    if (current.status === "completed") return "completed";
    if (current.status === "duplicate") return "duplicate";
    if (current.userId === deletedPaymentAccount) {
      await Purchase.updateOne({ _id: current._id }, {
        status: "completed", paidAt: new Date(), checkoutState: "closed", $unset: { checkoutUrl: 1 },
      }, { session });
      return "completed";
    }
    await lockUserAccount(current.userId, session);

    const owned = await Purchase.exists({
      userId: current.userId, book: current.book, status: "completed",
    }).session(session);
    const status = owned ? "duplicate" : "completed";
    await Purchase.updateOne({ _id: current._id }, {
      status, paidAt: new Date(), checkoutState: "closed", $unset: { checkoutUrl: 1 },
    }, { session });
    await enqueueNotification({
      id: "book-paid:" + reference, userId: current.userId, type: "book",
      title: owned ? "Book payment needs review" : "Book purchase confirmed",
      body: owned ? "We received a second payment. Your book is already in My Library."
        : "Your book is ready in My Library.",
    }, session);
    return status;
  });
  if (result === "duplicate") paymentNeedsReview();
  return true;
};

export const initializeSubscriptionPayment = async (paymentData: {
  email: string;
  firstName: string;
  lastName: string;
  planId: string | string[];
  userId: string | undefined;
}) => {
  const { userId } = paymentData;
  if (!mongoose.isObjectIdOrHexString(paymentData.planId) || !userId) {
    throw new Error("Invalid subscription plan");
  }
  const plan = await SubscriptionPlan.findById(paymentData.planId);
  if (!plan || plan.status !== "active" || !Number.isFinite(plan.price) || plan.price <= 0 ||
      !Number.isSafeInteger(plan.durationDays) || plan.durationDays <= 0) {
    throw new Error("Invalid subscription plan");
  }

  const scope = { userId, plan: plan._id };
  return startCheckout(Subscription, {
    customer: { ...paymentData, userId }, kind: "subscription", scope,
    owned: paidSubscriptionPeriod,
    conflict: new CheckoutConflict("PLAN_ALREADY_SUBSCRIBED", "You are already subscribed to this plan."),
    amount: plan.price, currency: plan.currency,
    reserve: (paymentRef, session) => Subscription.create([{
      ...scope, amount: plan.price, currency: plan.currency,
      durationDays: plan.durationDays, planName: plan.name, status: SubscriptionStatus.PENDING,
      paymentRef, checkoutState: "initializing",
    }], { session }),
    verify: verifySubscriptionPayment,
  });
};

export const verifySubscriptionPayment = async (reference: string) => {
  const subscription = await Subscription.findOne({ paymentRef: reference });
  if (!subscription) throw new PaymentVerificationError("Subscription not found");
  if (subscription.status === SubscriptionStatus.DUPLICATE) paymentNeedsReview();
  if (subscription.paidAt || subscription.startDate) return true;

  const plan = await SubscriptionPlan.findById(subscription.plan);
  const currency = subscription.currency ?? plan?.currency ?? "ETB";
  const state = await readChapaPaymentStatus(reference, subscription.amount, currency);
  if (state !== "success") {
    await Subscription.updateOne({ _id: subscription._id, status: { $in: unsettledSubscriptions } },
      state === "cancelled"
        ? { status: SubscriptionStatus.ABANDONED, checkoutState: "closed", $unset: { checkoutUrl: 1 } }
        : { status: SubscriptionStatus.FAILED });
    return Boolean(await Subscription.exists({ _id: subscription._id, startDate: { $exists: true } }));
  }

  const durationDays = subscription.durationDays ?? plan?.durationDays;
  const result = await Subscription.db.transaction(async (session) => {
    const current = await Subscription.findById(subscription._id).session(session);
    if (!current) throw new PaymentVerificationError("Subscription not found");
    if (current.status === SubscriptionStatus.DUPLICATE) return "duplicate";
    if (current.paidAt || current.startDate) return "active";

    const now = new Date();
    if (current.userId === deletedPaymentAccount) {
      await Subscription.updateOne({ _id: current._id }, {
        status: SubscriptionStatus.EXPIRED, paidAt: now, currency, checkoutState: "closed",
        $unset: { checkoutUrl: 1 },
      }, { session });
      return "active";
    }
    if (!durationDays || durationDays <= 0) throw new Error("Subscription duration is unavailable");
    await lockUserAccount(current.userId, session);
    const active = await Subscription.exists({
      userId: current.userId, plan: current.plan, ...paidSubscriptionPeriod(),
    }).session(session);
    const endDate = new Date(now.getTime() + durationDays * 86_400_000);
    await Subscription.updateOne({ _id: current._id }, {
      status: active ? SubscriptionStatus.DUPLICATE : SubscriptionStatus.ACTIVE,
      paidAt: now, currency, checkoutState: "closed", $unset: { checkoutUrl: 1 },
      ...(active ? {} : { startDate: now, endDate }),
    }, { session });

    if (!active) {
      const longest = await Subscription.findOne({
        userId: current.userId, ...paidSubscriptionPeriod(),
      }).sort({ endDate: -1 }).session(session);
      await User.updateOne({ firebaseUid: current.userId }, {
        is_premium: true, premium_until: longest?.endDate ?? endDate,
      }, { session });
    }
    await enqueueNotification({
      id: "subscription-paid:" + reference, userId: current.userId, type: "subscription",
      title: active ? "Subscription payment needs review" : "Subscription payment confirmed",
      body: active ? "We received a second payment. Your current plan is still active."
        : "Your teaching access is active. View your plan to see when it ends.",
    }, session);
    return active ? "duplicate" : "active";
  });
  if (result === "duplicate") paymentNeedsReview();
  return true;
};
