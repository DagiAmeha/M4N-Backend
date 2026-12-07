import type { ClientSession } from "mongoose";
import { User } from "./user.model.js";

// Financial records for deleted accounts are kept without a member identifier.
export const deletedPaymentAccount = "mfn:deleted-account";

export async function lockUserAccount(userId: string, session: ClientSession) {
  const result = await User.updateOne(
    { firebaseUid: userId },
    { $inc: { subscriptionRevision: 1 } },
    { session, timestamps: false },
  );
  if (!result.matchedCount) throw new Error("Account profile not found");
}
