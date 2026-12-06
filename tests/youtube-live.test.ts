import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { isYouTubeBroadcastLive } from "../src/modules/live/youtube-live.js";

afterEach(() => jest.restoreAllMocks());

describe("YouTube broadcast status", () => {
  it("checks for a broadcast that has started and shares the lookup between viewers", async () => {
    const fetchVideo = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      items: [{
        snippet: { liveBroadcastContent: "live" },
        liveStreamingDetails: { actualStartTime: "2026-12-03T08:00:00Z" },
      }],
    }));
    const results = await Promise.all([
      isYouTubeBroadcastLive("test-live-1", "unused-test-key"),
      isYouTubeBroadcastLive("test-live-1", "unused-test-key"),
    ]);
    expect(results).toEqual([true, true]);
    expect(fetchVideo).toHaveBeenCalledTimes(1);
  });

  it("rejects scheduled or ended broadcasts", async () => {
    jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ items: [{ snippet: { liveBroadcastContent: "upcoming" } }] }))
      .mockResolvedValueOnce(Response.json({ items: [{
        snippet: { liveBroadcastContent: "live" },
        liveStreamingDetails: { actualStartTime: "2026-12-03T08:00:00Z", actualEndTime: "2026-12-03T09:00:00Z" },
      }] }));
    await expect(isYouTubeBroadcastLive("scheduled-1", "unused-test-key")).resolves.toBe(false);
    await expect(isYouTubeBroadcastLive("test-ended1", "unused-test-key")).resolves.toBe(false);
  });

  it("treats an unavailable verification service as offline", async () => {
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Service unavailable"));
    await expect(isYouTubeBroadcastLive("unavailable", "unused-test-key")).resolves.toBe(false);
  });
});
