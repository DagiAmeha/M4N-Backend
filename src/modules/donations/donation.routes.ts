import { Router } from "express";
import axios from "axios";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "../auth/auth.middleware.js";
import { User } from "../users/user.model.js";
import Donation from "./donation.model.js";
import { paymentResultUrl } from "../payments/payment-result.js";

const router = Router();

router.post("/initialize", authMiddleware, async (req, res) => {
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 1 || Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
    return res.status(400).json({ message: "Enter a valid donation amount" });
  }
  const key = process.env.CHAPA_SECRET || process.env.CHAPA_TEST_SECRET_KEY;
  const baseUrl = process.env.BASE_URL;
  if (!key || !baseUrl || !/^https?:\/\//.test(baseUrl)) {
    return res.status(503).json({ message: "Payment service is not configured" });
  }
  try {
    const user = await User.findOne({ firebaseUid: req.userId });
    if (!user) return res.status(404).json({ message: "Account profile not found" });
    const names = user.username.trim().split(/\s+/);
    const txRef = `church-donation-${randomUUID()}`;
    const response = await axios.post<{ data?: { checkout_url?: string } }>(
      "https://api.chapa.co/v1/transaction/initialize",
      {
        amount: amount.toFixed(2), currency: "ETB", email: user.email,
        first_name: names[0] || "Church", last_name: names.slice(1).join(" ") || "Member",
        tx_ref: txRef,
        callback_url: `${baseUrl.replace(/\/$/, "")}/api/donations/verify/${txRef}`,
        return_url: `${baseUrl.replace(/\/$/, "")}/api/donations/verify/${txRef}`,
      },
      { headers: { Authorization: `Bearer ${key}` } },
    );
    const checkoutUrl = response.data?.data?.checkout_url;
    if (!checkoutUrl) throw new Error("Chapa returned no checkout URL");
    await Donation.create({
      userId: req.userId, amount, currency: "ETB", paymentRef: txRef,
      message: typeof req.body.message === "string" ? req.body.message.slice(0, 1000) : "",
    });
    return res.json({ checkoutUrl });
  } catch (error) {
    console.error("Donation checkout failed:", error);
    return res.status(502).json({ message: "Unable to start donation checkout" });
  }
});

router.get("/verify/:txRef", async (req, res) => {
  const resultUrl = (status: "success" | "pending" | "failed") => paymentResultUrl(status, "donation", req.params.txRef);
  const key = process.env.CHAPA_SECRET || process.env.CHAPA_TEST_SECRET_KEY;
  if (!key) return res.status(503).json({ message: "Payment service is not configured" });
  try {
    const donation = await Donation.findOne({ paymentRef: req.params.txRef });
    if (!donation) return res.status(404).json({ message: "Donation not found" });
    if (donation.status === "completed") return res.redirect(resultUrl("success"));
    const response = await axios.get<{ data?: { status?: string; amount?: string | number; currency?: string } }>(
      `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(req.params.txRef)}`,
      { headers: { Authorization: `Bearer ${key}` } },
    );
    const verified = response.data?.data;
    if (Number(verified?.amount) !== donation.amount ||
        (verified?.currency && verified.currency !== donation.currency)) {
      throw new Error("Donation amount or currency mismatch");
    }
    if (verified?.status !== "success") {
      return res.redirect(resultUrl(verified?.status === "failed" || verified?.status === "cancelled" ? "failed" : "pending"));
    }
    const updated = await Donation.findOneAndUpdate(
      { _id: donation._id, status: "pending" },
      { $set: { status: "completed", paidAt: new Date() } },
    );
    if (updated) {
      await User.updateOne({ firebaseUid: donation.userId }, { $inc: { total_donations: donation.amount } });
    }
    return res.redirect(resultUrl("success"));
  } catch (error) {
    console.error("Donation verification failed:", error);
    return res.redirect(resultUrl("failed"));
  }
});

export default router;
