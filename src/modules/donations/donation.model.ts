import mongoose from "mongoose";

const donationSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  amount: { type: Number, required: true, min: 1 },
  currency: { type: String, default: "ETB" },
  message: { type: String, default: "" },
  paymentRef: { type: String, required: true, unique: true },
  status: { type: String, enum: ["pending", "completed", "failed", "abandoned"], default: "pending" },
  paidAt: Date,
  nextVerificationAt: Date,
}, { timestamps: true });

donationSchema.index({ status: 1, nextVerificationAt: 1, createdAt: 1 });
donationSchema.index({ userId: 1, status: 1, paidAt: -1 });

export default mongoose.model("Donation", donationSchema);
