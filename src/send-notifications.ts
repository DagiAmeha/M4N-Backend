import "dotenv/config";
import mongoose from "mongoose";
import "./config/firebase.js";
import { connectDB } from "./config/db.js";
import { runNotificationJobs } from "./jobs/notifications.job.js";
import { finishAccountDeletions } from "./modules/auth/account-deletion.service.js";

try {
  await connectDB();
  const jobs = await Promise.allSettled([runNotificationJobs(), finishAccountDeletions()]);
  const failure = jobs.find((job) => job.status === 'rejected');
  if (failure) throw failure.reason;
} catch (error) {
  console.error("Scheduled maintenance failed:", error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
