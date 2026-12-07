import { model, Schema } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  profileImages: { type: [String], default: [] },
  nextAttemptAt: { type: Date, required: true, index: true },
});

// This record exists only until Firebase and file cleanup have completed.
export default model("AccountDeletion", schema);
