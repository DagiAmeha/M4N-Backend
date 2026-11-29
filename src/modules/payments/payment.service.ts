import axios from "axios";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import Purchase from "../purchases/purchase.model.js";
import Book from "../books/book.model.js";
import { SubscriptionPlan } from "../subscriptions/plan.model.js";
import Subscription from "../subscriptions/subscription.model.js";
import { eligibleSubscriptionStatuses, SubscriptionStatus } from "../subscriptions/subscription.types.js";
import { User } from "../users/user.model.js";
import { PaymentVerificationError, verifyChapaTransaction } from "./chapa-verification.js";

const generateTxRef = (prefix: string) =>
  `${prefix}-${randomUUID().replace(/-/g, "").slice(0, 24)}`;

const formatChapaError = (error: unknown) => {
  const err = error as { response?: { data?: unknown }; message?: string };
  return err?.response?.data ?? err?.message ?? error;
};
/**
 * ================================
 * INITIALIZE PAYMENT
 * ================================
 * Creates a Chapa checkout session
 * and stores a pending purchase.
 */
export const initializeBookPayment = async (paymentData: {
  email: string;
  firstName: string;
  lastName: string;
  userId: string;
  bookId: string | string[];
}) => {
  try {
    const bookId = Array.isArray(paymentData.bookId)
      ? paymentData.bookId[0]
      : paymentData.bookId;

    if (!mongoose.isObjectIdOrHexString(bookId)) throw new Error("Invalid book ID");
    const bookObjId = new mongoose.Types.ObjectId(bookId);
    // 1. Get book from database (NEVER trust client price)
    const book = await Book.findById(bookObjId);
    if (!book || book.isActive === false) {
      throw new Error("Book not found");
    }
    if (await Purchase.exists({ userId: paymentData.userId, book: bookObjId, status: "completed" })) {
      throw new Error("Book already purchased");
    }
    const amount = Number(book.price);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Invalid book price");
    const chapaKey = process.env.CHAPA_SECRET || process.env.CHAPA_TEST_SECRET_KEY;
    const baseUrl = process.env.BASE_URL?.replace(/\/+$/, "");
    if (!chapaKey || !baseUrl) throw new Error("Payment service is not configured");

    // 2. Generate unique transaction reference
    const tx_ref = generateTxRef("church-tx");

    // 3. Prepare payload for Chapa
    const payload = {
      amount: amount.toString(),
      currency: "ETB",
      email: paymentData.email,
      first_name: paymentData.firstName,
      last_name: paymentData.lastName,
      tx_ref: tx_ref,

      // Chapa notifies backend here
      callback_url: `${baseUrl}/api/payments/book/verify/${tx_ref}`,

      // User browser redirected here
      return_url: `${baseUrl}/api/payments/book/verify/${tx_ref}`,
    };

    // 4. Call Chapa initialize API
    const response = await axios.post<{ data?: { checkout_url?: string } }>(
      "https://api.chapa.co/v1/transaction/initialize",
      payload,
      {
        headers: {
          Authorization: `Bearer ${chapaKey}`,
        },
        timeout: 15_000,
      },
    );

    const checkoutUrl = response.data?.data?.checkout_url;

    if (!checkoutUrl) {
      throw new Error("Failed to get checkout URL from Chapa");
    }

    // 5. Store pending purchase in database
    await Purchase.create({
      userId: paymentData.userId,
      book: bookObjId,
      amount,
      paymentRef: tx_ref,
      status: "pending",
      bookTitle: book.title,
      bookCover: book.coverImage,
    });

    // 6. Send checkout link to frontend
    return checkoutUrl;
  } catch (error) {
    console.error("Payment Initialization Error:", formatChapaError(error));
    throw error;
  }
};

/**
 * ================================
 * VERIFY PAYMENT
 * ================================
 * Called by Chapa after payment.
 * Confirms payment and unlocks book.
 */
export const verifyBookPayment = async (reference: string) => {
  const purchase = await Purchase.findOne({ paymentRef: reference });
  if (!purchase) throw new PaymentVerificationError("Purchase not found");
  if (purchase.status === "completed") return true;

  const paid = await verifyChapaTransaction(reference, purchase.amount, "ETB");
  await Purchase.updateOne(
    { _id: purchase._id, status: { $in: ["pending", "failed", "abandoned"] } },
    paid ? { status: "completed", paidAt: new Date() } : { status: "failed" },
  );
  return paid || Boolean(await Purchase.exists({ _id: purchase._id, status: "completed" }));
};

export const initializeSubscriptionPayment = async (paymentData: {
  email: string;
  firstName: string;
  lastName: string;
  planId: string | string[];
  userId: string | undefined;
}) => {
  if (!mongoose.isObjectIdOrHexString(paymentData.planId) || !paymentData.userId) {
    throw new Error("Invalid subscription plan");
  }
  const plan = await SubscriptionPlan.findById(paymentData.planId);

  if (!plan || plan.status !== "active" || !Number.isFinite(plan.price) || plan.price <= 0 ||
      !Number.isSafeInteger(plan.durationDays) || plan.durationDays <= 0) {
    throw new Error("Invalid subscription plan");
  }

  const chapaKey =
    process.env.CHAPA_SECRET || process.env.CHAPA_TEST_SECRET_KEY;
  if (!chapaKey) {
    throw new Error("Chapa API key is not configured");
  }
  const baseUrl = process.env.BASE_URL?.replace(/\/+$/, "");
  if (!baseUrl) throw new Error("Chapa API key is not configured");

  const tx_ref = generateTxRef("church-sub");

  const payload = {
    amount: plan.price.toString(),
    currency: plan.currency,
    email: paymentData.email,
    first_name: paymentData.firstName,
    last_name: paymentData.lastName,
    tx_ref,
    callback_url: `${baseUrl}/api/payments/subscription/verify/${tx_ref}`,
    return_url: `${baseUrl}/api/payments/subscription/verify/${tx_ref}`,
  };

  let response;
  try {
    response = await axios.post<{ data?: { checkout_url?: string } }>(
      "https://api.chapa.co/v1/transaction/initialize",
      payload,
      { headers: { Authorization: `Bearer ${chapaKey}` }, timeout: 15_000 },
    );
  } catch (error) {
    console.error("Subscription Initialization Error:", formatChapaError(error));
    throw new Error("Failed to initialize subscription payment");
  }

  const checkoutUrl = response.data?.data?.checkout_url;
  if (!checkoutUrl) {
    throw new Error("Chapa did not return a checkout URL");
  }

  await Subscription.create({
    userId: paymentData.userId,
    plan: plan._id,
    paymentRef: tx_ref,
    amount: plan.price,
    currency: plan.currency,
    durationDays: plan.durationDays,
    planName: plan.name,
    status: SubscriptionStatus.PENDING,
  });

  return checkoutUrl;
};

export const verifySubscriptionPayment = async (reference: string) => {
  const subscription = await Subscription.findOne({ paymentRef: reference });
  if (!subscription) throw new PaymentVerificationError("Subscription not found");
  if (subscription.paidAt || subscription.startDate) return true;

  const plan = await SubscriptionPlan.findById(subscription.plan);
  const currency = subscription.currency ?? plan?.currency ?? "ETB";
  const paid = await verifyChapaTransaction(reference, subscription.amount, currency);
  const pending = { $in: [SubscriptionStatus.PENDING, SubscriptionStatus.FAILED, SubscriptionStatus.ABANDONED, "PENDING", "FAILED"] as const };
  if (!paid) {
    await Subscription.updateOne({ _id: subscription._id, status: pending }, { status: SubscriptionStatus.FAILED });
    return Boolean(await Subscription.exists({ _id: subscription._id, startDate: { $exists: true } }));
  }

  const durationDays = subscription.durationDays ?? plan?.durationDays;
  if (!durationDays || durationDays <= 0) throw new Error("Subscription duration is unavailable");
  return Subscription.db.transaction(async (session) => {
    // Serialize payments and expiry for the same account.
    const user = await User.findOneAndUpdate(
      { firebaseUid: subscription.userId },
      { $inc: { subscriptionRevision: 1 } },
      { session },
    );
    if (!user) throw new Error("Account profile not found");
    const current = await Subscription.findById(subscription._id).session(session);
    if (current?.paidAt || current?.startDate) return true;
    if (!current) throw new Error("Subscription not found");

    const now = new Date();
    const previous = await Subscription.findOne({
      userId: subscription.userId,
      plan: subscription.plan,
      status: { $in: eligibleSubscriptionStatuses },
      endDate: { $gt: now },
    }).sort({ endDate: -1 }).session(session);
    const endDate = new Date((previous?.endDate ?? now).getTime() + durationDays * 86_400_000);

    await Subscription.updateOne({ _id: current._id }, {
      status: SubscriptionStatus.ACTIVE,
      startDate: now,
      paidAt: now,
      endDate,
      currency,
    }, { session });
    const longest = await Subscription.findOne({
      userId: subscription.userId, status: { $in: eligibleSubscriptionStatuses }, endDate: { $gt: now },
    }).sort({ endDate: -1 }).session(session);
    await User.updateOne({ _id: user._id }, {
      is_premium: true, premium_until: longest?.endDate ?? endDate,
    }, { session });
    return true;
  });
};
