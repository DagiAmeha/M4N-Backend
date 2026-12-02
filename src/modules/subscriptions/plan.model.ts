import mongoose, { Schema } from "mongoose";
import { PlanStatus, ISubscriptionPlan } from "./plan.types.js";

const planSchema = new Schema<ISubscriptionPlan>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },

    slug: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    price: {
      type: Number,
      required: true,
      min: 0.01,
    },

    currency: {
      type: String,
      default: "ETB",
    },

    durationDays: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Duration must be a whole number",
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    status: {
      type: String,
      enum: Object.values(PlanStatus),
      default: PlanStatus.ACTIVE,
      index: true,
    },
  },
  { timestamps: true },
);

export const SubscriptionPlan = mongoose.model<ISubscriptionPlan>(
  "SubscriptionPlan",
  planSchema,
);
