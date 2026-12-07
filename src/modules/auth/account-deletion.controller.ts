import type { Request, Response } from "express";
import admin from "../../config/firebase.js";
import { finishAccountDeletions, queueAccountDeletion } from "./account-deletion.service.js";

export async function deleteOwnAccount(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const bearer = /^Bearer (\S+)$/i.exec(req.get("Authorization") ?? "");
  if (!bearer) return res.sendStatus(401);

  let identity;
  try {
    identity = await admin.auth().verifyIdToken(bearer[1], true);
  } catch {
    return res.sendStatus(401);
  }

  const ageSeconds = Date.now() / 1000 - identity.auth_time;
  if (!Number.isFinite(ageSeconds) || ageSeconds < -60 || ageSeconds > 5 * 60) {
    return res.status(403).json({ code: "RECENT_SIGN_IN_REQUIRED" });
  }
  try {
    await queueAccountDeletion(identity.uid);
    res.status(202).json({ success: true });
    void finishAccountDeletions(identity.uid).catch(() => {
      console.error("Account deletion cleanup could not start; it will retry.");
    });
  } catch {
    return res.status(503).json({ message: "Could not start account deletion. Try again." });
  }
}
