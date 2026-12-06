import cron from "node-cron";
import type { Model } from "mongoose";
import Donation from "../modules/donations/donation.model.js";
import { verifyDonationPayment } from "../modules/donations/donation.routes.js";
import Purchase from "../modules/purchases/purchase.model.js";
import Subscription from "../modules/subscriptions/subscription.model.js";
import { verifyBookPayment, verifySubscriptionPayment } from "../modules/payments/payment.service.js";
import { PaymentPendingError } from "../modules/payments/payment-result.js";
import { CheckoutUnpaidError } from "../modules/payments/chapa-verification.js";

const minute = 60_000;
const day = 1_440 * minute;

async function reconcilePayments(model: Model<any>, verify: (reference: string) => Promise<boolean>) {
  const now = new Date();
  for (let index = 0; index < 10; index += 1) {
    // Claim work atomically so multiple server instances do not retry the same row.
    const payment = await model.findOneAndUpdate({
      $and: [
        { $or: [
          { status: { $in: ["pending", "PENDING"] } },
          { status: { $in: ["failed", "FAILED"] }, createdAt: { $gte: new Date(now.getTime() - 2 * day) } },
          { status: "abandoned", createdAt: { $gte: new Date(now.getTime() - 30 * day) } },
        ] },
        { $or: [{ nextVerificationAt: null }, { nextVerificationAt: { $lte: now } }] },
      ],
      createdAt: { $lte: new Date(now.getTime() - 5 * minute) },
      checkoutState: { $nin: ["closed", "initializing"] },
    }, { $set: { nextVerificationAt: new Date(now.getTime() + 15 * minute) } }, {
      sort: { nextVerificationAt: 1, createdAt: 1 },
      timestamps: false,
    }).select("paymentRef createdAt").lean<{ paymentRef: string; createdAt: Date }>();
    if (!payment) return;

    try {
      await verify(payment.paymentRef);
    } catch (error) {
      if (error instanceof CheckoutUnpaidError && payment.createdAt.getTime() < now.getTime() - 2 * day) {
        await model.updateOne({ paymentRef: payment.paymentRef, status: { $in: ["pending", "PENDING"] } },
          { status: "abandoned" });
      } else if (!(error instanceof PaymentPendingError)) {
        console.error("Payment reconciliation failed for", payment.paymentRef, error);
      }
    }
    if (payment.createdAt.getTime() < now.getTime() - day) {
      await model.updateOne({ paymentRef: payment.paymentRef, status: { $in: ["pending", "failed", "PENDING", "FAILED", "abandoned"] } },
        { $set: { nextVerificationAt: new Date(now.getTime() + day) } }, { timestamps: false });
    }
  }
}

export function startPaymentReconciliationJob() {
  if (!process.env.CHAPA_SECRET && !process.env.CHAPA_TEST_SECRET_KEY) return;
  cron.schedule("*/5 * * * *", async () => {
    const results = await Promise.allSettled([
      reconcilePayments(Purchase, verifyBookPayment),
      reconcilePayments(Donation, verifyDonationPayment),
      reconcilePayments(Subscription, verifySubscriptionPayment),
    ]);
    for (const result of results) {
      if (result.status === "rejected") console.error("Payment reconciliation failed:", result.reason);
    }
  }, { noOverlap: true });
}
