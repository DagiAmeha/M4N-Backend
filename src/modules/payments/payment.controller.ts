import { Request, Response } from "express";
import {
  initializeBookPayment,
  initializeSubscriptionPayment,
} from "./payment.service.js";
import { UserService } from "../users/user.service.js";
import Purchase from "../purchases/purchase.model.js";
import Donation from "../donations/donation.model.js";

export const getPaymentHistoryController = async (req: Request, res: Response) => {
  try {
    const purchases = await Purchase.find({ userId: req.userId })
      .populate("book", "title coverImage")
      .sort({ createdAt: -1 });
    const donations = await Donation.find({ userId: req.userId }).sort({ createdAt: -1 });
    return res.status(200).json({
      success: true,
      data: { purchases, donations },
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
    console.error("initializeBookPaymentController error:", error);
    return res.status(500).json({ message: "Failed to initialize payment" });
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
    console.error("initializeSubscriptionPaymentController error:", error);
    const message = error instanceof Error ? error.message : "Payment service is unavailable";
    if (message === "Account profile not found") {
      return res.status(404).json({ message: "Account profile not found. Please sign in again." });
    }
    if (message === "Invalid subscription plan") {
      return res.status(400).json({ message: "This subscription plan is unavailable." });
    }
    if (message === "Chapa API key is not configured") {
      return res.status(503).json({ message: "Payment service is not configured." });
    }
    return res.status(502).json({ message: "Payment service is unavailable. Please try again." });
  }
};

export default initializeBookPaymentController;
