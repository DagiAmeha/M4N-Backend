import mongoose, { Schema, model } from "mongoose";
import { ISubscription, SubscriptionStatus } from "./subscription.types.js";

const subscriptionSchema = new Schema<ISubscription>(
  {
    userId: {
      type: String,
      required: true,
    },

    plan: {
      type: Schema.Types.ObjectId,
      ref: "SubscriptionPlan",
      required: true,
      index: true,
    },

    status: {
      type: String,
      enum: Object.values(SubscriptionStatus),
      required: true,
      default: SubscriptionStatus.PENDING,
      index: true,
    },

    paymentRef: {
      type: String,
      required: true,
      unique: true, // prevents duplicate webhook activation
      index: true,
    },

    amount: {
      type: Number,
      required: true,
    },
    currency: String,
    planName: String,
    durationDays: Number,
    paidAt: Date,
    checkoutState: { type: String, enum: ["initializing", "open", "closed"], select: false },
    checkoutUrl: { type: String, select: false },
    nextVerificationAt: Date,

    startDate: {
      type: Date,
      index: true,
    },

    endDate: {
      type: Date,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

subscriptionSchema.index({ status: 1, nextVerificationAt: 1, createdAt: 1 });
subscriptionSchema.index({ userId: 1, status: 1, endDate: -1 });
subscriptionSchema.index({ userId: 1, plan: 1, status: 1, endDate: -1 });
const Subscription = model<ISubscription>("Subscription", subscriptionSchema);

export default Subscription;
