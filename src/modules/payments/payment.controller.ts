import { Request, Response } from "express";
import {
  initializeBookPayment,
  initializeSubscriptionPayment,
} from "./payment.service.js";
import { UserService } from "../users/user.service.js";
import Purchase from "../purchases/purchase.model.js";
import Donation from "../donations/donation.model.js";
import Subscription from "../subscriptions/subscription.model.js";
import { SubscriptionStatus } from "../subscriptions/subscription.types.js";
import { CheckoutConflict } from "./checkout.service.js";

export const getPaymentHistoryController = async (req: Request, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ message: "Authentication is required" });
    const paidOrder = { paidAt: -1, createdAt: -1, _id: -1 } as const;
    const [purchases, donations, subscriptions] = await Promise.all([
      Purchase.find({ userId, status: { $in: ["completed", "duplicate"] } })
        .select("book bookTitle bookCover amount status paidAt createdAt")
        .populate("book", "title coverImage").sort(paidOrder).lean(),
      Donation.find({ userId, status: "completed" })
        .select("amount currency status paidAt createdAt").sort(paidOrder).lean(),
      Subscription.find({
        userId,
        $or: [
          { paidAt: { $type: "date" } },
          { status: { $in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.CANCELLED, SubscriptionStatus.EXPIRED,
            "ACTIVE", "CANCELLED", "EXPIRED"] }, startDate: { $type: "date" } },
        ],
      }).select("plan planName amount currency status paidAt startDate createdAt")
        .populate("plan", "name currency").sort(paidOrder).lean(),
    ]);
    return res.status(200).json({
      success: true,
      data: { purchases, donations, subscriptions },
    });
  } catch (error) {
    console.error("getPaymentHistoryController error:", error);
    return res.status(500).json({ message: "Failed to load payment history" });
  }
};

const getAuthenticatedCustomer = async (userId: string | undefined) => {
  if (!userId) throw new Error("Authentication is required");

  const user = await UserService.findByFirebaseId(userId);
  if (!user) throw new Error("Account profile not found");

  const names = user.username.trim().split(/\s+/).filter(Boolean);
  return {
    userId,
    email: user.email,
    firstName: names[0] ?? "Church",
    lastName: names.slice(1).join(" ") || "Member",
  };
};

export const initializeBookPaymentController = async (
  req: Request,
  res: Response,
) => {
  const userId = req.userId; // from auth middleware
  const bookId = req.params.bookId ?? req.body?.bookId;
  try {
    if (!userId || !bookId) {
      return res.status(400).json({ message: "Authentication and book are required" });
    }

    const customer = await getAuthenticatedCustomer(userId);

    const checkoutUrl = await initializeBookPayment({
      ...customer,
      bookId,
    });

    return res.status(200).json({ checkoutUrl });
  } catch (error) {
    if (error instanceof CheckoutConflict) return res.status(409).json({ code: error.code, message: error.message });
    const message = error instanceof Error ? error.message : "";
    if (message === "Invalid book ID" || message === "Invalid book price") return res.status(400).json({ message });
    if (message === "Book not found" || message === "Account profile not found") return res.status(404).json({ message });
    if (message === "Payment service is not configured") return res.status(503).json({ message });
    return res.status(502).json({ message: "Failed to initialize payment" });
  }
};
export const initializeSubscriptionPaymentController = async (
  req: Request,
  res: Response,
) => {
  const userId = req.userId; // from auth middleware
  const { planId } = req.params;
  try {
    const customer = await getAuthenticatedCustomer(userId);

    const checkoutUrl = await initializeSubscriptionPayment({
      ...customer,
      planId,
    });

    return res.status(200).json({ checkoutUrl });
  } catch (error) {
    if (error instanceof CheckoutConflict) return res.status(409).json({ code: error.code, message: error.message });
    const message = error instanceof Error ? error.message : "Payment service is unavailable";
    if (message === "Account profile not found") {
      return res.status(404).json({ message: "Account profile not found. Please sign in again." });
    }
    if (message === "Invalid subscription plan") {
      return res.status(400).json({ message: "This subscription plan is unavailable." });
    }
    if (message === "Payment service is not configured") {
      return res.status(503).json({ message: "Payment service is not configured." });
    }
    return res.status(502).json({ message: "Payment service is unavailable. Please try again." });
  }
};

export default initializeBookPaymentController;
