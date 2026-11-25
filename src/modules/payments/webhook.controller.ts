import { Request, Response } from "express";
import { verifyBookPayment, verifySubscriptionPayment } from "./payment.service.js";
import { paymentResultUrl, PaymentPendingError } from "./payment-result.js";

export const verifyBookPaymentController = async (req: Request, res: Response) => {
  const reference = String(req.params.tx_ref);
  try {
    const success = await verifyBookPayment(reference);
    return res.redirect(paymentResultUrl(success ? "success" : "failed", "book", reference));
  } catch (error) {
    console.error("Book payment verification failed:", error);
    return res.redirect(paymentResultUrl(error instanceof PaymentPendingError ? "pending" : "failed", "book", reference));
  }
};

export const verifySubscriptionController = async (req: Request, res: Response) => {
  const reference = String(req.params.tx_ref);
  try {
    const success = await verifySubscriptionPayment(reference);
    return res.redirect(paymentResultUrl(success ? "success" : "failed", "subscription", reference));
  } catch (error) {
    console.error("Subscription payment verification failed:", error);
    return res.redirect(paymentResultUrl(error instanceof PaymentPendingError ? "pending" : "failed", "subscription", reference));
  }
};
