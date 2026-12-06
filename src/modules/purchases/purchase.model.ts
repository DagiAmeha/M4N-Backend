import mongoose, { Schema } from "mongoose";
import { IPurchase } from "./purchase.types.js";

const PurchaseSchema = new Schema<IPurchase>(
  {
    userId: {
      type: String,
      required: true,
    },
    book: {
      type: Schema.Types.ObjectId,
      ref: "Book",
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    paymentRef: {
      type: String,
      required: true,
      unique: true,
    },
    status: {
      type: String,
      enum: ["pending", "completed", "failed", "abandoned", "duplicate"],
      default: "pending",
    },
    paidAt: Date,
    checkoutState: { type: String, enum: ["initializing", "open", "closed"], select: false },
    checkoutUrl: { type: String, select: false },
    nextVerificationAt: Date,
    bookTitle: String,
    bookCover: String,
  },
  { timestamps: true },
);
PurchaseSchema.index({ status: 1, nextVerificationAt: 1, createdAt: 1 });
PurchaseSchema.index({ userId: 1, book: 1, status: 1 });
export default mongoose.model("Purchase", PurchaseSchema);
