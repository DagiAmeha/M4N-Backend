import axios from "axios";
import { randomUUID } from "node:crypto";
import type { ClientSession, Model, QueryFilter } from "mongoose";
import { User } from "../users/user.model.js";
import { CheckoutNotFoundError, CheckoutUnpaidError } from "./chapa-verification.js";
import { PaymentPendingError } from "./payment-result.js";

export type CheckoutConflictCode = "BOOK_ALREADY_OWNED" | "PLAN_ALREADY_SUBSCRIBED" | "CHECKOUT_IN_PROGRESS";

export class CheckoutConflict extends Error {
  constructor(readonly code: CheckoutConflictCode, message: string) {
    super(message);
  }
}

const unsettledPaymentStatuses = ["pending", "failed", "abandoned", "PENDING", "FAILED"] as const;

interface CheckoutAttempt {
  paymentRef: string;
  createdAt: Date;
  checkoutState?: "initializing" | "open" | "closed";
  checkoutUrl?: string;
}

interface Customer {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
}

interface CheckoutOptions<T> {
  customer: Customer;
  kind: "book" | "subscription";
  scope: QueryFilter<T>;
  owned: () => QueryFilter<T>;
  conflict: CheckoutConflict;
  reserve: (reference: string, session: ClientSession) => Promise<unknown>;
  amount: number;
  currency: string;
  verify: (reference: string) => Promise<boolean>;
}

const initializationWindow = 60_000;
// Chapa permits retries on the same checkout for up to one hour.
const checkoutRetryWindow = 60 * 60_000;

export async function lockPaymentAccount(userId: string, session: ClientSession) {
  const result = await User.updateOne(
    { firebaseUid: userId },
    { $inc: { subscriptionRevision: 1 } },
    { session, timestamps: false },
  );
  if (!result.matchedCount) throw new Error("Account profile not found");
}

const inProgress = () => new CheckoutConflict(
  "CHECKOUT_IN_PROGRESS", "A payment is in progress. Please try again shortly.",
);

async function cancelCheckout(reference: string, key: string) {
  try {
    const response = await axios.put<{ status?: string }>(
      `https://api.chapa.co/v1/transaction/cancel/${encodeURIComponent(reference)}`,
      undefined,
      { headers: { Authorization: `Bearer ${key}` }, timeout: 10_000 },
    );
    return response.data?.status === "success";
  } catch {
    return false;
  }
}

export async function startCheckout<T extends CheckoutAttempt>(
  model: Model<T>, options: CheckoutOptions<T>,
): Promise<string> {
  const { customer, kind, scope, owned, conflict, reserve, amount, currency, verify } = options;
  const key = process.env.CHAPA_SECRET || process.env.CHAPA_TEST_SECRET_KEY;
  const baseUrl = process.env.BASE_URL?.replace(/\/+$/, "");
  if (!key || !baseUrl) throw new Error("Payment service is not configured");

  const open = {
    $and: [scope, { status: { $in: unsettledPaymentStatuses }, checkoutState: { $ne: "closed" } }],
  } as QueryFilter<T>;
  const reference = `church-${kind === "book" ? "tx" : "sub"}-${randomUUID().replace(/-/g, "").slice(0, 24)}`;

  for (let i = 0; i < 5; i += 1) {
    const previous = await model.db.transaction(async (session) => {
      await lockPaymentAccount(customer.userId, session);
      if (await model.exists({ $and: [scope, owned()] }).session(session)) throw conflict;
      const attempt = await model.findOne(open).select("+checkoutUrl +checkoutState")
        .sort({ createdAt: 1 }).session(session).lean<CheckoutAttempt>();
      if (attempt) return attempt;

      // Publish the reservation before calling the provider. Concurrent requests
      // can only reuse this reference or wait for its checkout URL.
      await reserve(reference, session);
      return null;
    });

    if (!previous) {
      const init = { paymentRef: reference, checkoutState: "initializing" } as QueryFilter<T>;
      try {
        const resultUrl = `${baseUrl}/api/payments/${kind}/verify/${reference}`;
        const response = await axios.post<{ data?: { checkout_url?: string } }>(
          "https://api.chapa.co/v1/transaction/initialize",
          {
            amount: amount.toString(), currency, email: customer.email,
            first_name: customer.firstName, last_name: customer.lastName,
            tx_ref: reference, callback_url: resultUrl, return_url: resultUrl,
          },
          { headers: { Authorization: `Bearer ${key}` }, timeout: 15_000 },
        );
        const checkoutUrl = response.data?.data?.checkout_url;
        if (!checkoutUrl || new URL(checkoutUrl).protocol !== "https:") {
          throw new Error("Invalid Chapa checkout URL");
        }
        const saved = await model.updateOne(init, { checkoutUrl, checkoutState: "open" });
        if (!saved.modifiedCount) throw inProgress();
        return checkoutUrl;
      } catch (error) {
        // An initializing reservation has never returned a checkout link.
        await model.updateOne(init, { status: "failed", checkoutState: "closed" });
        if (error instanceof CheckoutConflict) throw error;
        throw new Error("Unable to initialize payment");
      }
    }

    const age = Date.now() - new Date(previous.createdAt).getTime();
    const pending = { $and: [open, { paymentRef: previous.paymentRef }] } as QueryFilter<T>;
    if (previous.checkoutState === "initializing") {
      if (age < initializationWindow) throw inProgress();
      await model.updateOne({ $and: [pending, { checkoutState: "initializing" }] }, {
        status: "abandoned", checkoutState: "closed",
      });
      continue;
    }

    let missingAtChapa = false;
    let confirmationPending = false;
    try {
      if (await verify(previous.paymentRef)) throw conflict;
    } catch (error) {
      if (!(error instanceof PaymentPendingError)) throw error;
      missingAtChapa = error instanceof CheckoutNotFoundError;
      confirmationPending = !missingAtChapa && !(error instanceof CheckoutUnpaidError);
    }
    // Verification may already have closed the checkout or recorded a payment.
    if (!await model.exists(pending)) continue;
    if (age < checkoutRetryWindow) {
      if (previous.checkoutUrl && !missingAtChapa) return previous.checkoutUrl;
      throw inProgress();
    }

    // An unpaid or failed attempt can still be payable. Issue another reference
    // only when Chapa has confirmed that the previous link is no longer usable.
    if (confirmationPending || (!missingAtChapa && !await cancelCheckout(previous.paymentRef, key))) {
      throw inProgress();
    }
    await model.updateOne(pending, { status: "abandoned", checkoutState: "closed", $unset: { checkoutUrl: 1 } });
  }
  throw inProgress();
}
