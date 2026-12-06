import axios from "axios";
import { PaymentPendingError } from "./payment-result.js";

interface ChapaTransaction {
  status?: string;
  amount?: number | string;
  currency?: string;
  tx_ref?: string;
  mode?: string;
}

export class CheckoutUnpaidError extends PaymentPendingError {}
export class CheckoutNotFoundError extends PaymentPendingError {}
export class PaymentVerificationError extends Error {}

export async function readChapaPaymentStatus(reference: string, amount: number, currency: string) {
  const key = process.env.CHAPA_SECRET || process.env.CHAPA_TEST_SECRET_KEY;
  if (!key) throw new PaymentPendingError("Payment verification is unavailable");

  let payment: ChapaTransaction | undefined;
  try {
    const response = await axios.get<{ data?: ChapaTransaction }>(
      `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${key}` }, timeout: 10_000 },
    );
    payment = response.data?.data;
  } catch (error) {
    // Chapa can return 404 for an unpaid checkout as well as an unknown reference.
    const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
    if (response?.status === 404) {
      const message = String(response.data?.message ?? "").trim();
      if (/^payment not paid yet\.?$/i.test(message)) {
        throw new CheckoutUnpaidError("Checkout has not been paid");
      }
      if (/^(invalid transaction|transaction not found)\.?$/i.test(message)) {
        throw new CheckoutNotFoundError("Chapa could not find the checkout");
      }
    }
    throw new PaymentPendingError("Payment is awaiting confirmation");
  }

  if (!payment || !["success", "failed", "cancelled"].includes(payment.status ?? "")) {
    throw new PaymentPendingError("Payment is awaiting confirmation");
  }
  const mode = key.startsWith("CHASECK_TEST-") ? "test" : key.startsWith("CHASECK_LIVE-") ? "live" : undefined;
  if (payment.tx_ref !== reference || payment.currency !== currency ||
      Number(payment.amount) !== amount || (mode && payment.mode !== mode)) {
    throw new PaymentVerificationError("Chapa transaction details do not match the payment");
  }
  return payment.status as "success" | "failed" | "cancelled";
}

export async function verifyChapaTransaction(reference: string, amount: number, currency: string) {
  return (await readChapaPaymentStatus(reference, amount, currency)) === "success";
}
