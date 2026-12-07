import { unlink } from "node:fs/promises";
import admin from "../../config/firebase.js";
import { localProfileImageName, profileImagePath } from "../../middlewares/upload.js";
import Donation from "../donations/donation.model.js";
import { Event } from "../events/event.model.js";
import { EventRegistration } from "../events/event.registration.model.js";
import Notification from "../notifications/notification.model.js";
import Purchase from "../purchases/purchase.model.js";
import Subscription from "../subscriptions/subscription.model.js";
import { Testimony } from "../testimonies/testimony.model.js";
import { deletedPaymentAccount } from "../users/user-lock.js";
import { User } from "../users/user.model.js";
import AccountDeletion from "./account-deletion.model.js";

export async function queueAccountDeletion(uid: string) {
  await User.db.transaction(async (session) => {
    await AccountDeletion.updateOne({ _id: uid }, {
      $setOnInsert: { nextAttemptAt: new Date() },
    }, { upsert: true, session });

    const profile = await User.findOneAndDelete({ firebaseUid: uid }, { session })
      .select("profile_image +profileImageFiles").lean();
    const profileImages = profile?.profileImageFiles ?? [];
    const currentPhoto = localProfileImageName(profile?.profile_image);
    if (currentPhoto) profileImages.push(currentPhoto);
    if (profileImages.length) {
      await AccountDeletion.updateOne({ _id: uid }, {
        $addToSet: { profileImages: { $each: profileImages } },
      }, { session });
    }

    const registrations = await EventRegistration.distinct("event_id", { user_id: uid }).session(session);
    await EventRegistration.deleteMany({ user_id: uid }, { session });
    for (const eventId of registrations) {
      const count = await EventRegistration.countDocuments({ event_id: eventId }).session(session);
      await Event.updateOne({ _id: eventId }, { registration_count: count }, { session });
    }
    await Testimony.updateMany(
      { $or: [{ likes: uid }, { "comments.user_id": uid }] },
      { $pull: { likes: uid, comments: { user_id: uid } } },
      { session },
    );
    await Notification.deleteMany({ userId: uid }, { session });

    // Keep receipts reconcilable by provider reference while removing the
    // Firebase ID, private checkout links and free-text donation notes.
    const owner = { userId: uid };
    await Purchase.updateMany(owner, {
      $set: { userId: deletedPaymentAccount }, $unset: { checkoutUrl: 1 },
    }, { session });
    await Subscription.updateMany(owner, {
      $set: { userId: deletedPaymentAccount }, $unset: { checkoutUrl: 1 },
    }, { session });
    await Donation.updateMany(owner, {
      $set: { userId: deletedPaymentAccount }, $unset: { message: 1 },
    }, { session });
  });
}

export async function finishAccountDeletions(uid?: string) {
  const now = new Date();
  for (let index = 0; index < (uid ? 1 : 10); index++) {
    const queued = await AccountDeletion.findOneAndUpdate(
      { ...(uid ? { _id: uid } : {}), nextAttemptAt: { $lte: now } },
      { nextAttemptAt: new Date(now.getTime() + 5 * 60_000) },
      { sort: { nextAttemptAt: 1 }, new: true },
    ).lean();
    if (!queued) return;

    try {
      try {
        await admin.auth().deleteUser(queued._id);
      } catch (error) {
        if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
      }
      for (const name of queued.profileImages) {
        const filePath = profileImagePath(name);
        if (!filePath) continue;
        // A legacy photo URL may be shared by more than one existing profile.
        const escapedName = name.replace(".", "\\.");
        if (await User.exists({ profile_image: { $regex: `/users/profiles/${escapedName}(?:[?#]|$)` } })) continue;
        try {
          await unlink(filePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      await AccountDeletion.deleteOne({ _id: queued._id });
    } catch (error) {
      const code = (error as { code?: string }).code;
      console.error("Account deletion cleanup will retry:", code ?? "cleanup error");
    }
  }
}
