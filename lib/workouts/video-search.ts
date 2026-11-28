import "server-only";

import { videoSearchQuery } from "@/lib/workouts/youtube";

export type VideoCandidate = { videoId: string; title: string; channel: string };

/** Decodes the few HTML entities YouTube puts in titles. */
function decode(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * Searches YouTube for a form tutorial. Embeddable, safe-search videos only;
 * returns up to 5 in YouTube's relevance order. Needs YOUTUBE_API_KEY (server only).
 */
export async function searchExerciseVideos(name: string): Promise<VideoCandidate[]> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new Error("Exercise videos aren't set up yet (missing YouTube key).");
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.search = new URLSearchParams({
    part: "snippet",
    type: "video",
    maxResults: "5",
    q: videoSearchQuery(name),
    videoEmbeddable: "true",
    safeSearch: "strict",
    relevanceLanguage: "en",
    key,
  }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(res.status === 403 ? "YouTube search limit reached for today." : "YouTube search failed.");
  const body = (await res.json()) as {
    items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }[];
  };
  return (body.items ?? [])
    .map((i) => ({
      videoId: i.id?.videoId ?? "",
      title: decode(i.snippet?.title ?? ""),
      channel: decode(i.snippet?.channelTitle ?? ""),
    }))
    .filter((c) => /^[A-Za-z0-9_-]{11}$/.test(c.videoId));
}
