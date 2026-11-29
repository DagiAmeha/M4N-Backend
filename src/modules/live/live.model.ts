import mongoose from "mongoose";

const liveSessionSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  youtubeVideoId: { type: String, default: "" },
  endsAt: { type: Date, default: null },
}, { timestamps: true });

export default mongoose.model("LiveSession", liveSessionSchema);
