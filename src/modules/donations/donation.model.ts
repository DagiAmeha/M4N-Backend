import mongoose from "mongoose";

const donationSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  amount: { type: Number, required: true, min: 1 },
  currency: { type: String, default: "ETB" },
  message: { type: String, default: "" },
  paymentRef: { type: String, required: true, unique: true },
  status: { type: String, enum: ["pending", "completed", "failed"], default: "pending" },
  paidAt: Date,
}, { timestamps: true });

export default mongoose.model("Donation", donationSchema);
