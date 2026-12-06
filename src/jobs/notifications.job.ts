import cron from "node-cron";
import Subscription from "../modules/subscriptions/subscription.model.js";
import { eligibleSubscriptionStatuses } from "../modules/subscriptions/subscription.types.js";
import { deliverNotifications, enqueueNotification } from "../modules/notifications/notification.service.js";

const reminderWindow = 3 * 86_400_000;
const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium", timeZone: "Africa/Addis_Ababa",
});

export async function queueExpiryReminders(now = new Date()) {
  const expiring = Subscription.aggregate<{
    _id: string; subscriptionId: string; endDate: Date;
  }>([
    { $match: { status: { $in: eligibleSubscriptionStatuses }, endDate: { $gt: now } } },
    { $sort: { endDate: -1, _id: 1 } },
    { $group: { _id: "$userId", subscriptionId: { $first: "$_id" }, endDate: { $first: "$endDate" } } },
    { $match: { endDate: { $lte: new Date(now.getTime() + reminderWindow) } } },
  ]).cursor();

  for await (const plan of expiring) {
    await enqueueNotification({
      id: "subscription-ending:" + plan.subscriptionId + ":" + plan.endDate.getTime(),
      userId: plan._id, type: "subscription",
      title: "Subscription ending soon",
      body: "Your teaching access ends on " + dateFormat.format(plan.endDate) + ".",
      pushUntil: plan.endDate,
    });
  }
}

export async function runNotificationJobs() {
  await queueExpiryReminders();
  await deliverNotifications();
}

export function startNotificationJobs() {
  const report = (error: unknown) => console.error("Notification job failed:", error);
  cron.schedule("* * * * *", () => deliverNotifications().catch(report), { noOverlap: true });
  cron.schedule("*/15 * * * *", () => queueExpiryReminders().catch(report), { noOverlap: true });
  void runNotificationJobs().catch(report);
}
