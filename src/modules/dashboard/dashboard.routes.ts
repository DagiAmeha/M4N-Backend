import { Router } from "express";
import type { PipelineStage } from "mongoose";
import { authMiddleware } from "../auth/auth.middleware.js";
import { adminOnly } from "../../middlewares/admin.middleware.js";
import Subscription from "../subscriptions/subscription.model.js";
import Purchase from "../purchases/purchase.model.js";
import Donation from "../donations/donation.model.js";

const router = Router();

function monthlyPipeline(year: number, statuses: string[], dateField: string): PipelineStage[] {
  const date = { $ifNull: [`$${dateField}`, "$createdAt"] };
  return [
    { $match: { status: { $in: statuses } } },
    { $addFields: { reportDate: date } },
    { $match: { reportDate: { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)) } } },
    { $group: { _id: { $month: "$reportDate" }, count: { $sum: 1 }, amount: { $sum: "$amount" } } },
  ];
}

router.get("/graph", authMiddleware, adminOnly, async (req, res) => {
  const year = Number(req.query.year ?? new Date().getFullYear());
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return res.status(400).json({ success: false, message: "year must be between 2000 and 2100" });
  }
  try {
    const [subscriptions, purchases, donations] = await Promise.all([
      Subscription.aggregate(monthlyPipeline(year, ["active", "cancelled", "expired", "ACTIVE", "CANCELLED", "EXPIRED"], "startDate")),
      Purchase.aggregate(monthlyPipeline(year, ["completed"], "paidAt")),
      Donation.aggregate(monthlyPipeline(year, ["completed"], "paidAt")),
    ]);
    const series = (rows: { _id: number; count: number; amount: number }[]) => {
      const counts = Array(12).fill(0) as number[];
      const amounts = Array(12).fill(0) as number[];
      for (const row of rows) {
        counts[row._id - 1] = row.count;
        amounts[row._id - 1] = row.amount;
      }
      return { counts, amounts, total_count: counts.reduce((a, b) => a + b, 0), total_amount: amounts.reduce((a, b) => a + b, 0) };
    };
    return res.json({ success: true, data: {
      year,
      months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
      series: {
        subscriptions: series(subscriptions),
        book_purchases: series(purchases),
        donations: series(donations),
      },
    } });
  } catch {
    return res.status(500).json({ success: false, message: "Failed to load graph" });
  }
});

export default router;
