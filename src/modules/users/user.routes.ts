import { Router } from "express";
import { authMiddleware } from "../auth/auth.middleware.js";
import { User } from "./user.model.js";
import { getNotificationInbox } from "../notifications/notification.service.js";

const router = Router();

router.get("/notifications", authMiddleware, async (req, res) => {
  if (!req.userId || req.emailVerified === false) return res.sendStatus(403);
  res.set("Cache-Control", "private, no-store");
  return res.json({ success: true, data: await getNotificationInbox(req.userId) });
});

router.post("/fcm-token", authMiddleware, async (req, res) => {
  if (!req.userId || req.emailVerified === false) return res.sendStatus(403);
  const token = req.body?.token;
  if (typeof token !== "string" || !token.trim() || token.length > 4096) {
    return res.status(400).json({ message: "A valid FCM token is required" });
  }
  try {
    const owner = { firebaseUid: req.userId };
    if (!await User.exists(owner)) return res.status(404).json({ message: "Account profile not found" });
    const deviceToken = token.trim();
    // A device can be reassigned when the previous account signed out offline.
    await User.updateMany({ firebaseUid: { $ne: req.userId }, fcm_tokens: deviceToken },
      { $pull: { fcm_tokens: deviceToken } });
    await User.updateOne(owner, { $addToSet: { fcm_tokens: deviceToken } });
    return res.json({ success: true });
  } catch (error) {
    console.error("FCM token save failed:", error);
    return res.status(500).json({ message: "Unable to save device token" });
  }
});

router.delete("/fcm-token", authMiddleware, async (req, res) => {
  if (!req.userId) return res.sendStatus(403);
  const token = req.body?.token;
  if (typeof token !== "string" || !token.trim() || token.length > 4096) {
    return res.status(400).json({ message: "A valid FCM token is required" });
  }
  try {
    await User.updateOne({ firebaseUid: req.userId }, { $pull: { fcm_tokens: token.trim() } });
    return res.sendStatus(204);
  } catch {
    return res.status(500).json({ message: "Unable to remove device token" });
  }
});

export default router;
