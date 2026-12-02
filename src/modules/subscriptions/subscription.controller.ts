import { Request, Response } from "express";
import {
  getActivePlans,
  getUserActiveSubscription,
  cancelSubscription,
  createPlan,
  updatePlan,
  archivePlan,
  type AdminPlanInput,
} from "./subscription.service.js";
import Subscription from "./subscription.model.js";
import { User } from "../users/user.model.js";
import { isObjectIdOrHexString } from "mongoose";

type PlanPayloadResult =
  | { ok: true; value: AdminPlanInput }
  | { ok: false; message: string };

const parsePlanPayload = (body: unknown): PlanPayloadResult => {
  const input = typeof body === "object" && body !== null
    ? body as Record<string, unknown>
    : {};
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = input.description === undefined || input.description === null
    ? ""
    : typeof input.description === "string" ? input.description.trim() : null;
  const price = typeof input.price === "number"
    ? input.price
    : typeof input.price === "string" && input.price.trim() ? Number(input.price) : NaN;
  const durationDays = typeof input.durationDays === "number"
    ? input.durationDays
    : typeof input.durationDays === "string" && input.durationDays.trim()
      ? Number(input.durationDays)
      : NaN;

  if (!name) return { ok: false, message: "Enter a plan name." };
  if (name.length > 80) return { ok: false, message: "Plan name must be 80 characters or less." };
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, message: "Enter a price above 0." };
  }
  if (!Number.isSafeInteger(durationDays) || durationDays <= 0) {
    return { ok: false, message: "Enter a whole number of days." };
  }
  if (description === null) return { ok: false, message: "Enter a valid description." };
  if (description.length > 500) {
    return { ok: false, message: "Description must be 500 characters or less." };
  }

  return {
    ok: true,
    value: {
      name,
      price,
      durationDays,
      ...(description ? { description } : {}),
    },
  };
};

export const getAllSubscriptionsController = async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [records, total] = await Promise.all([
      Subscription.find().populate("plan", "name price currency durationDays")
        .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Subscription.countDocuments(),
    ]);
    const users = await User.find({ firebaseUid: { $in: records.map((r) => r.userId) } })
      .select("firebaseUid username email").lean();
    const byUid = new Map(users.map((user) => [user.firebaseUid, user]));
    res.json({ success: true, data: records.map((record) => ({
      ...record, user: byUid.get(record.userId) ?? null,
    })), pagination: { total, page, limit, pages: Math.ceil(total / limit) } });
  } catch {
    res.status(500).json({ success: false, message: "Failed to load subscriptions" });
  }
};
/* ======================================================
   ADMIN: CREATE PLAN
====================================================== */
export const createPlanController = async (req: Request, res: Response) => {
  const parsed = parsePlanPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ success: false, message: parsed.message });

  try {
    const plan = await createPlan(parsed.value);
    res.status(201).json({ success: true, data: plan });
  } catch {
    res.status(500).json({ success: false, message: "Failed to create plan" });
  }
};

export const updatePlanController = async (req: Request, res: Response) => {
  const planId = String(req.params.planId ?? "");
  if (!isObjectIdOrHexString(planId)) {
    return res.status(400).json({ success: false, message: "Invalid plan ID" });
  }
  const parsed = parsePlanPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ success: false, message: parsed.message });

  try {
    const plan = await updatePlan(planId, parsed.value);
    if (!plan) return res.status(404).json({ success: false, message: "Plan not found" });
    return res.json({ success: true, message: "Plan updated", data: plan });
  } catch {
    return res.status(500).json({ success: false, message: "Failed to update plan" });
  }
};

export const deletePlanController = async (req: Request, res: Response) => {
  const planId = String(req.params.planId ?? "");
  if (!isObjectIdOrHexString(planId)) {
    return res.status(400).json({ success: false, message: "Invalid plan ID" });
  }

  try {
    const plan = await archivePlan(planId);
    if (!plan) return res.status(404).json({ success: false, message: "Plan not found" });
    return res.json({ success: true, message: "Plan deleted" });
  } catch {
    return res.status(500).json({ success: false, message: "Failed to delete plan" });
  }
};

/* ======================================================
   GET AVAILABLE PLANS
====================================================== */
export const getPlansController = async (_req: Request, res: Response) => {
  try {
    const plans = await getActivePlans();
    res.json({ success: true, data: plans });
  } catch (error) {
    res.status(500).json({ message: "Failed to load plans" });
  }
};

/* ======================================================
   GET MY SUBSCRIPTION
====================================================== */
export const mySubscriptionController = async (req: Request, res: Response) => {
  try {
    const userId = req.userId;

    const subscription = await getUserActiveSubscription(userId);

    res.json({
      success: true,
      data: subscription,
    });
  } catch (error) {
    error instanceof Error
      ? res.status(400).json({ message: error.message })
      : res.status(500).json({ message: "Failed to fetch subscription" });
  }
};

/* ======================================================
   CANCEL SUBSCRIPTION
====================================================== */
export const cancelSubscriptionController = async (
  req: Request,
  res: Response,
) => {
  try {
    const userId = req.userId;

    const sub = await cancelSubscription(userId);

    res.json({
      success: true,
      message: "Subscription cancelled",
      data: sub,
    });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
};
