import { createHash, randomUUID } from "node:crypto";
import { getMessaging } from "firebase-admin/messaging";
import type { ClientSession } from "mongoose";
import { User } from "../users/user.model.js";
import Notification, { type NotificationEvent } from "./notification.model.js";

const minute = 60_000;
const day = 1_440 * minute;
const pushBatchSize = 200;
const invalidTokenCodes = new Set([
  "messaging/invalid-registration-token",
  "messaging/registration-token-not-registered",
]);

type NewNotification = Pick<NotificationEvent, "type" | "title" | "body"> & {
  id: string;
  userId?: string;
  pushUntil?: Date;
};

export async function enqueueNotification(event: NewNotification, session?: ClientSession) {
  const now = new Date();
  await Notification.updateOne({ _id: event.id }, { $setOnInsert: {
    userId: event.userId ?? null, type: event.type, title: event.title, body: event.body,
    createdAt: now, expiresAt: new Date(now.getTime() + 90 * day),
    nextAttemptAt: now, pushUntil: event.pushUntil ?? new Date(now.getTime() + day),
  } }, { upsert: true, session });
}

export async function getNotificationInbox(userId: string) {
  const account = await User.findOne({ firebaseUid: userId }).select("createdAt").lean();
  if (!account) return [];
  const events = await Notification.find({ $or: [
    { userId },
    { userId: null, createdAt: { $gte: account.createdAt ?? new Date(0) } },
  ] }).select("_id type title body createdAt").sort({ createdAt: -1, _id: -1 }).limit(100).lean();
  return events.map(({ _id, type, title, body, createdAt }) => ({
    id: _id, type, title, body, receivedAt: createdAt,
  }));
}

async function sendBatch(event: NotificationEvent, tokens: string[]) {
  if (event.userId) {
    // Ignore ambiguous legacy tokens so account receipts reach their owner only.
    const shared = await User.distinct("fcm_tokens", {
      firebaseUid: { $ne: event.userId }, fcm_tokens: { $in: tokens },
    });
    const blocked = new Set(shared);
    tokens = tokens.filter((token) => !blocked.has(token));
    if (!tokens.length) return false;
  }
  const tag = createHash("sha256").update(event._id).digest("hex");
  const result = await getMessaging().sendEachForMulticast({
    tokens,
    notification: { title: event.title, body: event.body },
    data: {
      notificationId: event._id, type: event.type, receivedAt: event.createdAt.toISOString(),
      ...(event.userId ? { userId: event.userId } : {}),
    },
    android: {
      priority: "high",
      ttl: Math.max(0, event.pushUntil.getTime() - Date.now()),
      notification: { tag },
    },
    apns: {
      headers: {
        "apns-collapse-id": tag,
        "apns-expiration": String(Math.floor(event.pushUntil.getTime() / 1_000)),
      },
    },
  });
  const invalid: string[] = [];
  let retry = false;
  result.responses.forEach((response, index) => {
    if (response.success) return;
    if (invalidTokenCodes.has(response.error?.code ?? "")) invalid.push(tokens[index]);
    else retry = true;
  });
  if (invalid.length) {
    await User.updateMany({ fcm_tokens: { $in: invalid } }, { $pull: { fcm_tokens: { $in: invalid } } });
  }
  return retry;
}

async function sendNotification(event: NotificationEvent) {
  const users = User.find({
    "fcm_tokens.0": { $exists: true },
    ...(event.userId ? { firebaseUid: event.userId } : {}),
  }).select("_id +fcm_tokens").lean().cursor();
  const seen = new Set<string>();
  let batch: string[] = [];
  let retry = false;
  for await (const user of users) {
    for (const token of user.fcm_tokens ?? []) {
      if (seen.has(token)) continue;
      seen.add(token);
      batch.push(token);
      if (batch.length >= pushBatchSize) {
        retry = (await sendBatch(event, batch)) || retry;
        batch = [];
      }
    }
  }
  if (batch.length) retry = (await sendBatch(event, batch)) || retry;
  return retry;
}

export async function deliverNotifications() {
  for (let index = 0; index < 25; index += 1) {
    const now = new Date();
    const claim = randomUUID();
    const event = await Notification.findOneAndUpdate({
      pushedAt: null, nextAttemptAt: { $lte: now }, pushUntil: { $gt: now },
    }, {
      $inc: { attempts: 1 },
      $set: { claim, nextAttemptAt: new Date(now.getTime() + 10 * minute) },
    }, { returnDocument: "after", sort: { nextAttemptAt: 1 } }).lean();
    if (!event) return;

    let retry = true;
    try {
      retry = await sendNotification(event);
    } catch (error) {
      console.error("Notification delivery failed:", event._id,
        (error as { code?: string } | null)?.code ?? "unknown error");
    }
    const update = retry
      ? { nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** event.attempts) * minute) }
      : { pushedAt: new Date() };
    await Notification.updateOne({ _id: event._id, claim }, { $set: update, $unset: { claim: 1 } });
  }
}
