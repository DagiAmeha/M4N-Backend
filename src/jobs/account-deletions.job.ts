import cron from "node-cron";
import { finishAccountDeletions } from "../modules/auth/account-deletion.service.js";

export function startAccountDeletionJob() {
  const run = () => finishAccountDeletions().catch(() => {
    console.error("Could not process account deletion requests; will retry.");
  });
  void run();
  cron.schedule("* * * * *", run, { noOverlap: true });
}
