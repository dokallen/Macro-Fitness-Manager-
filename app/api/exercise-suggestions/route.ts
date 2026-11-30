import { NextResponse } from "next/server";
import { z } from "zod";

import { callCoachClaudeChat } from "@/lib/coach-chat";
import { calendarDateIn, describeProfileForAi, readProfile } from "@/lib/profile/profile";
import type { Json } from "@/lib/types";
import {
  buildSuggestionRequest,
  buildSuggestionSystemPrompt,
  parseSuggestions,
  readStoredSuggestions,
  suggestionKey,
} from "@/lib/workouts/suggestions";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  purpose: z.enum(["superset", "swap", "add", "cardio"]),
  /** The exercise (superset, swap) or the day's name (add). */
  anchor: z.string().trim().min(1).max(160),
  focus: z.string().trim().max(120).optional(),
  dayExercises: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
});

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

/**
 * POST: Coach's exercise picks (Phase 4.3), asked once per exercise (or day)
 * and kept, so opening the picker again is instant and costs nothing.
 * Nothing in the plan changes here.
 */
export async function POST(req: Request) {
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
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid request" }, 400);
  const { purpose, anchor, focus, dayExercises } = parsed.data;
  // A day's picks depend on what it trains, not only its name.
  const key = suggestionKey((purpose === "add" || purpose === "cardio") && focus ? `${anchor} ${focus}` : anchor);
  if (!key) return json({ error: "Invalid request" }, 400);

  const { data: cached } = await supabase
    .from("exercise_suggestions")
    .select("suggestions")
    .eq("user_id", user.id)
    .eq("purpose", purpose)
    .eq("anchor_key", key)
    .maybeSingle();
  if (cached) return json({ suggestions: readStoredSuggestions(cached.suggestions) });

  const { data: prefRows } = await supabase.from("user_preferences").select("key, value").eq("user_id", user.id);
  const profile = describeProfileForAi(readProfile(prefRows ?? []), calendarDateIn(new Date()));

  let suggestions;
  try {
    const reply = await callCoachClaudeChat({
      system: buildSuggestionSystemPrompt(purpose),
      messages: [{ role: "user", content: buildSuggestionRequest({ purpose, anchor, focus, dayExercises, profile }) }],
      timeoutMs: 25_000,
    });
    suggestions = parseSuggestions(reply);
  } catch (e) {
    console.error("exercise-suggestions: Claude call failed", e);
    return json({ error: "Coach's picks aren't available right now. Type your own instead." }, 502);
  }
  if (!suggestions.length) return json({ error: "Coach's picks aren't available right now. Type your own instead." }, 502);

  await supabase
    .from("exercise_suggestions")
    .upsert({ user_id: user.id, purpose, anchor_key: key, suggestions: suggestions as unknown as Json }, { onConflict: "user_id,purpose,anchor_key" });
  return json({ suggestions });
}
