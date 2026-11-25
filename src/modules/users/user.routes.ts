import { Router } from "express";
import { authMiddleware } from "../auth/auth.middleware.js";
import { User } from "./user.model.js";

const router = Router();

router.post("/fcm-token", authMiddleware, async (req, res) => {
  const token = req.body?.token;
  if (typeof token !== "string" || !token.trim() || token.length > 4096) {
    return res.status(400).json({ message: "A valid FCM token is required" });
  }
  try {
    const user = await User.findOneAndUpdate(
      { firebaseUid: req.userId },
      { $addToSet: { fcm_tokens: token.trim() } },
      { new: true },
    );
    if (!user) return res.status(404).json({ message: "Account profile not found" });
    return res.json({ success: true });
  } catch (error) {
    console.error("FCM token save failed:", error);
    return res.status(500).json({ message: "Unable to save device token" });
  }
});

export default router;
