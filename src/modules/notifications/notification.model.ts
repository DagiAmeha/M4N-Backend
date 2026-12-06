import { Schema, model } from "mongoose";

export type NotificationType = "teaching" | "donation" | "book" | "subscription";

export interface NotificationEvent {
  _id: string;
  userId: string | null;
  type: NotificationType;
  title: string;
  body: string;
  createdAt: Date;
  expiresAt: Date;
  pushUntil: Date;
  nextAttemptAt: Date;
  attempts: number;
  claim?: string;
  pushedAt?: Date;
}

const schema = new Schema<NotificationEvent>({
  _id: { type: String, required: true },
  userId: { type: String, default: null },
  type: { type: String, enum: ["teaching", "donation", "book", "subscription"], required: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  pushUntil: { type: Date, required: true },
  nextAttemptAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  claim: String,
  pushedAt: Date,
});

schema.index({ userId: 1, createdAt: -1 });
schema.index({ pushedAt: 1, nextAttemptAt: 1, pushUntil: 1 });

export default model("Notification", schema);
