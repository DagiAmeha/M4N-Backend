type VideoLookup = {
  items?: Array<{
    snippet?: { liveBroadcastContent?: string };
    liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string };
  }>;
};

let lastCheck: { videoId: string; refreshAt: number; result: Promise<boolean> } | undefined;

export function isYouTubeBroadcastLive(videoId: string, apiKey: string): Promise<boolean> {
  const now = Date.now();
  if (lastCheck?.videoId === videoId && lastCheck.refreshAt > now) {
    return lastCheck.result;
  }

  const url = new URL("https://www.googleapis.com/youtube/v3/videos");
  url.search = new URLSearchParams({
    id: videoId,
    part: "snippet,liveStreamingDetails",
    fields: "items(snippet/liveBroadcastContent,liveStreamingDetails(actualStartTime,actualEndTime))",
    key: apiKey,
  }).toString();

  const result = (async () => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4_000) });
      if (!response.ok) return false;
      const { items } = await response.json() as VideoLookup;
      const video = items?.[0];
      return video?.snippet?.liveBroadcastContent === "live" &&
        Boolean(video.liveStreamingDetails?.actualStartTime) &&
        !video.liveStreamingDetails?.actualEndTime;
    } catch {
      return false;
    }
  })();
  lastCheck = { videoId, refreshAt: now + 20_000, result };
  return result;
}
