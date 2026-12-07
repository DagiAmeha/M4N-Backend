import "dotenv/config";
import { ENV } from "./config/env.js";
import { validateProductionEnvironment, prepareUploadDirectories } from "./config/production.js";

const startServer = async () => {
  try {
    if (process.env.NODE_ENV === "production") validateProductionEnvironment();
    await prepareUploadDirectories();
    const { default: app } = await import("./app.js");
    const { connectDB } = await import("./config/db.js");
    const { startSubscriptionExpiryJob } = await import("./jobs/subscription-expiry.job.js");
    const { startPaymentReconciliationJob } = await import("./jobs/payment-reconciliation.job.js");
    const { startNotificationJobs } = await import("./jobs/notifications.job.js");
    const { startAccountDeletionJob } = await import("./jobs/account-deletions.job.js");
    const { default: Notification } = await import("./modules/notifications/notification.model.js");
    const { default: AccountDeletion } = await import("./modules/auth/account-deletion.model.js");
    // Connect to MongoDB
    await connectDB();
    const { migrateEventSchedules } = await import("./modules/events/event.migration.js");
    await migrateEventSchedules();
    await Notification.init();
    await AccountDeletion.init();

    // Start server
    app.listen(ENV.PORT, () => {
      console.log(`Server is running on port ${ENV.PORT}`);
      console.log(`Health check: http://localhost:${ENV.PORT}/health`);
      console.log(`Auth API: http://localhost:${ENV.PORT}/api/auth`);

      // start background jobs
      startSubscriptionExpiryJob();
      startPaymentReconciliationJob();
      startNotificationJobs();
      startAccountDeletionJob();
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
};

startServer();
