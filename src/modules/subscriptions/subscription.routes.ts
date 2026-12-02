import { Router } from "express";
import {
  getPlansController,
  mySubscriptionController,
  cancelSubscriptionController,
  getAllSubscriptionsController,
  createPlanController,
  updatePlanController,
  deletePlanController,
} from "./subscription.controller.js";
import { initializeSubscriptionPaymentController } from "../payments/payment.controller.js";
import { authMiddleware } from "../auth/auth.middleware.js";
import { adminOnly } from "../../middlewares/admin.middleware.js";

const router = Router();

/**
 * Subscription routes:
 * GET /plans - list all active subscription plans
 * POST /:planId/initiate - initiate subscription payment for a plan
 * GET /my-subscription - get current user's active subscription
 * POST /:subscriptionId/cancel - cancel current user's subscription
 * POST /admin/plans - create a new subscription plan (admin only)
 */

router.get("/plans", authMiddleware, getPlansController);
router.get("/all", authMiddleware, adminOnly, getAllSubscriptionsController);
router.post(
  "/:planId/initiate",
  authMiddleware,
  initializeSubscriptionPaymentController,
);
router.get("/my-subscription", authMiddleware, mySubscriptionController);
router.delete(
  "/:subscriptionId/cancel",
  authMiddleware,
  cancelSubscriptionController,
);
router.post("/plans/create", authMiddleware, adminOnly, createPlanController);
router.put("/plans/:planId", authMiddleware, adminOnly, updatePlanController);
router.delete("/plans/:planId", authMiddleware, adminOnly, deletePlanController);

export default router;
