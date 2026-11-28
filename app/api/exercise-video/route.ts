import { NextResponse } from "next/server";
import { z } from "zod";

import type { Json } from "@/lib/types";
import { searchExerciseVideos, type VideoCandidate } from "@/lib/workouts/video-search";
import { normalizeExerciseName, parseYouTubeId } from "@/lib/workouts/youtube";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

type Saved = { videoId: string; title: string; channel: string; source: string; candidates: VideoCandidate[] };

function readCandidates(raw: unknown): VideoCandidate[] {
  return Array.isArray(raw)
    ? raw.filter((c): c is VideoCandidate => Boolean(c && typeof c === "object" && typeof (c as VideoCandidate).videoId === "string"))
    : [];
}

/**
 * GET ?name=Exercise: the exercise's saved video. The first time, YouTube is
 * searched once and the top result saved, so the video is the same every time.
 */
export async function GET(req: Request) {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);
  const name = new URL(req.url).searchParams.get("name")?.trim().slice(0, 80) ?? "";
  const key = normalizeExerciseName(name);
  if (!key) return json({ error: "Exercise name is required." }, 400);

  const { data: row, error } = await supabase
    .from("user_exercise_videos")
    .select("youtube_video_id, title, channel, source, candidates")
    .eq("user_id", user.id)
    .eq("canonical_name", key)
    .maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (row) {
    const saved: Saved = {
      videoId: row.youtube_video_id,
      title: row.title,
      channel: row.channel,
      source: row.source,
      candidates: readCandidates(row.candidates),
    };
    return json(saved);
  }

  let found: VideoCandidate[];
  try {
    found = await searchExerciseVideos(name);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Video search failed." }, 502);
  }
  const top = found[0];
  if (!top) return json({ error: `No video found for ${name}.` }, 404);
  const candidates = found.slice(1);
  const { error: insErr } = await supabase.from("user_exercise_videos").upsert(
    {
      user_id: user.id,
      canonical_name: key,
      youtube_video_id: top.videoId,
      title: top.title,
      channel: top.channel,
      candidates: candidates as unknown as Json,
      source: "search",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,canonical_name", ignoreDuplicates: true }
  );
  if (insErr) return json({ error: insErr.message }, 500);
  const saved: Saved = { ...top, source: "search", candidates };
  return json(saved);
}

const putSchema = z.discriminatedUnion("action", [
  // Pick another result, or paste a link.
  z.object({ action: z.literal("set"), name: z.string().trim().min(1).max(80), link: z.string().trim().min(1).max(300), title: z.string().trim().max(200).optional(), channel: z.string().trim().max(120).optional() }),
  // Undo: forget the saved video so the next open searches again.
  z.object({ action: z.literal("reset"), name: z.string().trim().min(1).max(80) }),
]);

/** Change the linked video ("wrong video"): pick a result, paste a link, or reset. */
export async function PUT(req: Request) {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid request" }, 400);
  const key = normalizeExerciseName(parsed.data.name);
  if (!key) return json({ error: "Exercise name is required." }, 400);

  if (parsed.data.action === "reset") {
    const { error } = await supabase.from("user_exercise_videos").delete().eq("user_id", user.id).eq("canonical_name", key);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  const videoId = parseYouTubeId(parsed.data.link);
  if (!videoId) return json({ error: "That isn't a YouTube link." }, 400);
  const { data: existing } = await supabase
    .from("user_exercise_videos")
    .select("candidates")
    .eq("user_id", user.id)
    .eq("canonical_name", key)
    .maybeSingle();
  const { error } = await supabase.from("user_exercise_videos").upsert(
    {
      user_id: user.id,
      canonical_name: key,
      youtube_video_id: videoId,
      title: parsed.data.title ?? "",
      channel: parsed.data.channel ?? "",
      candidates: (existing?.candidates ?? []) as Json,
      source: "user",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,canonical_name" }
  );
  if (error) return json({ error: error.message }, 500);
  return json({ videoId });
}
