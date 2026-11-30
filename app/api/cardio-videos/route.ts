import { NextResponse } from "next/server";
import { z } from "zod";

import type { Json } from "@/lib/types";
import { mergeCardioVideos, readVideoChannels, type CardioVideo } from "@/lib/workouts/cardio";
import { searchWorkoutVideos } from "@/lib/workouts/video-search";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Searches are kept this long, so the same search doesn't spend the YouTube quota again. */
const CACHE_MS = 3 * 24 * 60 * 60 * 1000;
/** Favorites searched for the "All" list (each is one YouTube search, about 100 quota units). */
const MAX_FAVORITES_SEARCHED = 3;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const querySchema = z.object({
  /** What to find, e.g. "45 min HIIT Cardio". */
  q: z.string().trim().min(2).max(120),
  minutes: z.coerce.number().int().min(1).max(600).optional(),
  /** One favorite channel, or none for all. */
  channel: z.string().trim().max(60).optional(),
  /** The video done last time, listed first. */
  last: z.string().regex(VIDEO_ID).optional(),
});

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

function readCached(v: unknown): CardioVideo[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(
      (x): x is CardioVideo =>
        Boolean(x) && typeof x.videoId === "string" && VIDEO_ID.test(x.videoId) && typeof x.title === "string" && typeof x.channel === "string"
    )
    .map((x) => ({ videoId: x.videoId, title: x.title, channel: x.channel, minutes: typeof x.minutes === "number" ? x.minutes : null }));
}

/**
 * GET: follow-along videos for a part of a cardio day (Phase 4.4), the user's
 * favorite channels first. Each YouTube search is kept for a few days, so
 * adding a favorite only searches for that one. Nothing in the plan changes.
 */
export async function GET(req: Request) {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = querySchema.safeParse({
    ...params,
    channel: params.channel || undefined,
    last: params.last || undefined,
    minutes: params.minutes || undefined,
  });
  if (!parsed.success) return json({ error: "Invalid request" }, 400);
  const { q, minutes, channel, last } = parsed.data;

  const { data: prefRows } = await supabase.from("user_preferences").select("key, value").eq("user_id", user.id);
  const favorites = readVideoChannels(prefRows ?? []);

  /** One YouTube search, from the cache when it's fresh. Empty results aren't kept. */
  const cachedSearch = async (query: string): Promise<CardioVideo[]> => {
    const key = `${query}|${minutes ?? ""}`.toLowerCase().slice(0, 300);
    const { data: hit } = await supabase
      .from("video_search_cache")
      .select("results, created_at")
      .eq("user_id", user.id)
      .eq("query_key", key)
      .maybeSingle();
    if (hit && Date.now() - new Date(hit.created_at).getTime() < CACHE_MS) return readCached(hit.results);
    const found = await searchWorkoutVideos(query, minutes ?? null);
    if (found.length) {
      await supabase
        .from("video_search_cache")
        .upsert(
          { user_id: user.id, query_key: key, results: found as unknown as Json, created_at: new Date().toISOString() },
          { onConflict: "user_id,query_key" }
        );
    }
    return found;
  };

  const searched = channel ? [channel] : favorites.slice(0, MAX_FAVORITES_SEARCHED);
  const queries = [...searched.map((c) => ({ channel: c, query: `${q} ${c}` })), ...(channel ? [] : [{ channel: "", query: `${q} follow along workout` }])];
  const settled = await Promise.allSettled(queries.map((x) => cachedSearch(x.query)));
  const ok = settled.filter((r) => r.status === "fulfilled").length;
  if (!ok) {
    const reason = (settled[0] as PromiseRejectedResult | undefined)?.reason;
    return json({ error: reason instanceof Error ? reason.message : "YouTube search failed.", favorites }, 502);
  }
  const results = settled.map((r) => (r.status === "fulfilled" ? r.value : []));
  const favoriteResults = queries.map((x, i) => ({ ...x, videos: results[i]! })).filter((x) => x.channel);
  const general = channel ? [] : results[results.length - 1]!;
  return json({ videos: mergeCardioVideos(favoriteResults, general, last ?? null), favorites });
}
