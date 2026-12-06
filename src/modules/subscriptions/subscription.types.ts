import { Types } from "mongoose";

export enum SubscriptionStatus {
  PENDING = "pending",
  ACTIVE = "active",
  EXPIRED = "expired",
  CANCELLED = "cancelled",
  FAILED = "failed", // used when renewal payment processed
  ABANDONED = "abandoned",
  DUPLICATE = "duplicate",
}

export const eligibleSubscriptionStatuses = [
  SubscriptionStatus.ACTIVE, SubscriptionStatus.CANCELLED, "ACTIVE", "CANCELLED",
] as const;

export interface ISubscription {
  userId: string;

  plan: Types.ObjectId;

  status: SubscriptionStatus | Uppercase<SubscriptionStatus>;

  paymentRef: string;

  amount: number;
  currency?: string;
  planName?: string;
  durationDays?: number;
  paidAt?: Date;
  nextVerificationAt?: Date;
  checkoutState?: "initializing" | "open" | "closed";
  checkoutUrl?: string;

  startDate?: Date;
  endDate?: Date;

  createdAt: Date;
  updatedAt: Date;
}
