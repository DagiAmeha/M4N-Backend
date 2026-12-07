import { Router } from "express";
import axios from "axios";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "../auth/auth.middleware.js";
import { User } from "../users/user.model.js";
import Donation from "./donation.model.js";
import { adminOnly } from "../../middlewares/admin.middleware.js";
import { paymentResultUrl, PaymentPendingError } from "../payments/payment-result.js";
import { PaymentVerificationError, verifyChapaTransaction } from "../payments/chapa-verification.js";
import { enqueueNotification } from "../notifications/notification.service.js";
import { deletedPaymentAccount, lockUserAccount } from "../users/user-lock.js";

const router = Router();

router.get("/all", authMiddleware, adminOnly, async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [records, total] = await Promise.all([
      Donation.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Donation.countDocuments(),
    ]);
    const users = await User.find({ firebaseUid: { $in: records.map((r) => r.userId) } })
      .select("firebaseUid username email").lean();
    const byUid = new Map(users.map((user) => [user.firebaseUid, user]));
    res.json({
      success: true, data: records.map((record) => ({
        ...record, user: byUid.get(record.userId) ?? null,
      })), pagination: { total, page, limit, pages: Math.ceil(total / limit) }
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to load donations" });
  }
});

router.post("/initialize", authMiddleware, async (req, res) => {
  const input = req.body?.amount;
  const amount = typeof input === "number" || typeof input === "string" ? Number(input) : NaN;
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || amount < 1 || Math.abs(cents - amount * 100) > 1e-6) {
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
    const txRef = `church-don-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const response = await axios.post<{ data?: { checkout_url?: string } }>(
      "https://api.chapa.co/v1/transaction/initialize",
      {
        amount: amount.toFixed(2), currency: "ETB", email: user.email,
        first_name: names[0] || "Church", last_name: names.slice(1).join(" ") || "Member",
        tx_ref: txRef,
        callback_url: `${baseUrl.replace(/\/$/, "")}/api/donations/verify/${txRef}`,
        return_url: `${baseUrl.replace(/\/$/, "")}/api/donations/verify/${txRef}`,
      },
      { headers: { Authorization: `Bearer ${key}` }, timeout: 15_000 },
    );
    const checkoutUrl = response.data?.data?.checkout_url;
    if (!checkoutUrl) throw new Error("Chapa returned no checkout URL");
    await Donation.db.transaction(async (session) => {
      await lockUserAccount(user.firebaseUid, session);
      await Donation.create([{
        userId: user.firebaseUid, amount, currency: "ETB", paymentRef: txRef,
        message: typeof req.body.message === "string" ? req.body.message.slice(0, 1000) : "",
      }], { session });
    });
    return res.json({ checkoutUrl });
  } catch (error) {
    const err = error as { response?: { data?: unknown }; message?: string };
    console.error(
      "Donation checkout failed:",
      err?.response?.data ?? err?.message ?? error,
    );
    return res.status(502).json({ message: "Unable to start donation checkout" });
  }
});

export async function verifyDonationPayment(reference: string) {
  const donation = await Donation.findOne({ paymentRef: reference });
  if (!donation) throw new Error("Donation not found");
  if (donation.status === "completed") return true;

  const paid = await verifyChapaTransaction(reference, donation.amount, donation.currency);
  const unsettled = { _id: donation._id, status: { $in: ["pending", "failed", "abandoned"] as const } };
  if (!paid) {
    await Donation.updateOne(unsettled, { status: "failed" });
    return Boolean(await Donation.exists({ _id: donation._id, status: "completed" }));
  }

  await Donation.db.transaction(async (session) => {
    const updated = await Donation.findOneAndUpdate(unsettled, {
      status: "completed", paidAt: new Date(),
    }, { session, new: true });
    if (updated && updated.userId !== deletedPaymentAccount) {
      await User.updateOne({ firebaseUid: updated.userId }, {
        $inc: { total_donations: updated.amount },
      }, { session });
      await enqueueNotification({
        id: "donation-paid:" + reference,
        type: "donation", userId: updated.userId,
        title: "Donation confirmed",
        body: "Thank you for your support. Your receipt is in Payment History.",
      }, session);
    }
  });
  return true;
}

router.get("/verify/:txRef", async (req, res) => {
  const reference = req.params.txRef;
  const resultUrl = (status: "success" | "pending" | "failed") => paymentResultUrl(status, "donation", reference);
  try {
    const paid = await verifyDonationPayment(reference);
    return res.redirect(resultUrl(paid ? "success" : "failed"));
  } catch (error) {
    if (error instanceof Error && error.message === "Donation not found") {
      return res.status(404).json({ message: error.message });
    }
    if (!(error instanceof PaymentPendingError)) console.error("Donation verification failed:", error);
    return res.redirect(resultUrl(error instanceof PaymentVerificationError ? "failed" : "pending"));
  }
});

export default router;
