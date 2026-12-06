import { Router } from "express";
import { authMiddleware } from "../auth/auth.middleware.js";
import { adminOnly } from "../../middlewares/admin.middleware.js";
import LiveSession from "./live.model.js";
import { isYouTubeBroadcastLive } from "./youtube-live.js";

const router = Router();

router.get("/", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const session = await LiveSession.findOne({ key: "current" }).lean();
    const youtubeVideoId = (session?.youtubeVideoId ?? process.env.LIVE_YOUTUBE_VIDEO_ID ?? "").trim();
    const validId = /^[a-zA-Z0-9_-]{11}$/.test(youtubeVideoId);
    const sessionIsActive = () => validId && (session
      ? Boolean(session.endsAt && session.endsAt.getTime() > Date.now())
      : process.env.LIVE_IS_NOW === "true");
    const youtubeKey = process.env.YOUTUBE_DATA_API_KEY?.trim();
    const youtubeLive = youtubeKey
      ? sessionIsActive() && await isYouTubeBroadcastLive(youtubeVideoId, youtubeKey)
      : undefined;
    const isLiveNow = sessionIsActive();
    return res.json({
      success: true,
      data: {
        isLiveNow,
        youtubeVideoId,
        ...(youtubeLive !== undefined && { youtubeLive: isLiveNow && youtubeLive }),
      },
    });
  } catch {
    return res.status(500).json({ success: false, message: "Failed to load live status" });
  }
});

router.post("/start", authMiddleware, adminOnly, async (req, res) => {
  const youtubeVideoId = typeof req.body?.youtubeVideoId === "string" ? req.body.youtubeVideoId.trim() : "";
  const durationMinutes = Number(req.body?.durationMinutes);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(youtubeVideoId) ||
      !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
    return res.status(400).json({ success: false, message: "Provide an 11-character YouTube video ID and a duration of 1–1440 minutes" });
  }
  try {
    const endsAt = new Date(Date.now() + durationMinutes * 60_000);
    await LiveSession.findOneAndUpdate({ key: "current" }, { youtubeVideoId, endsAt }, { upsert: true, new: true });
    return res.json({ success: true, message: "Live session started", data: { isLiveNow: true, youtubeVideoId, endsAt } });
  } catch {
    return res.status(500).json({ success: false, message: "Failed to start live session" });
  }
});

router.post("/stop", authMiddleware, adminOnly, async (_req, res) => {
  try {
    await LiveSession.findOneAndUpdate({ key: "current" }, { youtubeVideoId: "", endsAt: null }, { upsert: true });
    return res.json({ success: true, message: "Live session stopped", data: { isLiveNow: false, youtubeVideoId: "" } });
  } catch {
    return res.status(500).json({ success: false, message: "Failed to stop live session" });
  }
});

export default router;
