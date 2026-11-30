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

export type WorkoutVideo = VideoCandidate & { minutes: number | null };

/** Minutes in an ISO 8601 duration like "PT45M12S" (rounded); null if unreadable. */
export function isoMinutes(iso: string | undefined): number | null {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? "");
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 60);
}

/**
 * Follow-along workout videos for a search (Phase 4.4), with their length.
 * `minutes` picks YouTube's length filter (over 20 min = long). Two API
 * calls: search, then lengths. Needs YOUTUBE_API_KEY (server only).
 */
export async function searchWorkoutVideos(query: string, minutes: number | null): Promise<WorkoutVideo[]> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new Error("Videos aren't set up yet (missing YouTube key).");
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.search = new URLSearchParams({
    part: "snippet",
    type: "video",
    maxResults: "8",
    q: query,
    videoEmbeddable: "true",
    safeSearch: "strict",
    relevanceLanguage: "en",
    // YouTube's bands: medium = 4-20 min, long = over 20. Near 20 min, don't filter.
    ...(minutes && minutes >= 25 ? { videoDuration: "long" } : minutes && minutes <= 15 ? { videoDuration: "medium" } : {}),
    key,
  }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(res.status === 403 ? "YouTube search limit reached for today." : "YouTube search failed.");
  const body = (await res.json()) as {
    items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }[];
  };
  const found = (body.items ?? [])
    .map((i) => ({ videoId: i.id?.videoId ?? "", title: decode(i.snippet?.title ?? ""), channel: decode(i.snippet?.channelTitle ?? "") }))
    .filter((c) => /^[A-Za-z0-9_-]{11}$/.test(c.videoId));
  if (!found.length) return [];
  const lengths = new Map<string, number | null>();
  try {
    const vurl = new URL("https://www.googleapis.com/youtube/v3/videos");
    vurl.search = new URLSearchParams({ part: "contentDetails", id: found.map((f) => f.videoId).join(","), key }).toString();
    const vres = await fetch(vurl, { signal: AbortSignal.timeout(10_000) });
    if (vres.ok) {
      const vb = (await vres.json()) as { items?: { id?: string; contentDetails?: { duration?: string } }[] };
      for (const v of vb.items ?? []) if (v.id) lengths.set(v.id, isoMinutes(v.contentDetails?.duration));
    }
  } catch {
    /* lengths are a nice-to-have */
  }
  return found.map((f) => ({ ...f, minutes: lengths.get(f.videoId) ?? null }));
}
