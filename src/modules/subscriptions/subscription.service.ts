import Subscription from "./subscription.model.js";
import { SubscriptionPlan } from "./plan.model.js";
import { eligibleSubscriptionStatuses, SubscriptionStatus } from "./subscription.types.js";
import slugify from "slugify";
import { PlanStatus } from "./plan.types.js";
import { User } from "../users/user.model.js";

const slugifyFn = (slugify as any).default ? (slugify as any).default : slugify;

export interface AdminPlanInput {
  name: string;
  price: number;
  durationDays: number;
  description?: string;
}

/* ======================================================
   CREATE NEW PLAN (ADMIN)
====================================================== */
export const createPlan = async (planData: AdminPlanInput) => {
  const base = slugifyFn(planData.name || "plan", {
    lower: true,
    strict: true,
  }) || "plan";
  let slug = base;
  let counter = 0;
  while (await SubscriptionPlan.exists({ slug })) {
    counter += 1;
    slug = `${base}-${counter}`;
  }
  const plan = await SubscriptionPlan.create({ ...planData, slug });
  return plan;
};

export const updatePlan = async (planId: string, planData: AdminPlanInput) => {
  const { description, ...requiredFields } = planData;
  const update = description
    ? { $set: { ...requiredFields, description } }
    : { $set: requiredFields, $unset: { description: 1 } };

  return SubscriptionPlan.findOneAndUpdate(
    { _id: planId, status: PlanStatus.ACTIVE },
    update,
    { new: true, runValidators: true },
  );
};

export const archivePlan = async (planId: string) => {
  return SubscriptionPlan.findOneAndUpdate(
    { _id: planId, status: PlanStatus.ACTIVE },
    { status: PlanStatus.INACTIVE },
    { new: true },
  );
};

/* ======================================================
   GET ALL ACTIVE PLANS
====================================================== */
export const getActivePlans = async () => {
  return SubscriptionPlan.find({ status: PlanStatus.ACTIVE }).sort({ price: 1 });
};

/* ======================================================
   GET USER ACTIVE SUBSCRIPTION
====================================================== */
export const getUserActiveSubscription = async (userId: string | undefined) => {
  if (!userId) {
    throw new Error("User ID is required");
  }
  return Subscription.findOne({
    userId,
    status: { $in: eligibleSubscriptionStatuses },
    endDate: { $gt: new Date() },
  }).sort({ endDate: -1 }).populate("plan");
};

/* ======================================================
   CHECK IF USER HAS ACTIVE SUBSCRIPTION
====================================================== */
export const hasActiveSubscription = async (
  userId: string,
): Promise<boolean> => {
  const sub = await Subscription.findOne({
    userId,
    status: { $in: eligibleSubscriptionStatuses },
    endDate: { $gt: new Date() },
  });

  return !!sub;
};

/* ======================================================
   CANCEL SUBSCRIPTION (DOES NOT REMOVE ACCESS UNTIL END)
====================================================== */
export const cancelSubscription = async (userId: string | undefined) => {
  if (!userId) throw new Error("User ID is required");
  const sub = await Subscription.findOneAndUpdate({
    userId, status: { $in: [SubscriptionStatus.ACTIVE, "ACTIVE"] }, endDate: { $gt: new Date() },
  }, { status: SubscriptionStatus.CANCELLED }, { sort: { endDate: -1 }, new: true });

  if (!sub) throw new Error("No active subscription");

  return sub;
};

/* ======================================================
   EXPIRE OLD SUBSCRIPTIONS (FOR CRON JOB)
====================================================== */
// services/subscription.service.js

export const expireSubscriptionsService = async () => {
  const now = new Date();
  const expired = {
    status: { $in: eligibleSubscriptionStatuses },
    endDate: { $lte: now },
  };
  const userIds = await Subscription.distinct("userId", expired);
  for (const userId of userIds) {
    await Subscription.db.transaction(async (session) => {
      const user = await User.findOneAndUpdate(
        { firebaseUid: userId }, { $inc: { subscriptionRevision: 1 } }, { session },
      );
      await Subscription.updateMany({ ...expired, userId },
        { status: SubscriptionStatus.EXPIRED }, { session });
      if (!user) return;
      const active = await Subscription.findOne({
        userId, status: { $in: eligibleSubscriptionStatuses }, endDate: { $gt: now },
      }).sort({ endDate: -1 }).session(session);
      await User.updateOne({ _id: user._id },
        active?.endDate ? { is_premium: true, premium_until: active.endDate }
          : { is_premium: false, $unset: { premium_until: 1 } },
        { session },
      );
    });
  }
};
