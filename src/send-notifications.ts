import "dotenv/config";
import mongoose from "mongoose";
import "./config/firebase.js";
import { connectDB } from "./config/db.js";
import { runNotificationJobs } from "./jobs/notifications.job.js";

try {
  await connectDB();
  await runNotificationJobs();
} catch (error) {
  console.error("Notification job failed:", error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
