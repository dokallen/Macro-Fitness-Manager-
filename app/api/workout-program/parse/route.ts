import { NextResponse } from "next/server";
import { z } from "zod";

import { callCoachClaudeWithTools } from "@/lib/coach-chat";
import { describeGoalPace, readGoalPace } from "@/lib/coaching/goal-pace";
import { calendarDateIn, describeProfileForAi, readProfile } from "@/lib/profile/profile";
import { programDraftSchema } from "@/lib/workouts/program-schema";
import { buildProgramSystemPrompt, buildProgramUserText, extractJson, fileBlock } from "@/lib/workouts/program-prompt";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Largest upload accepted: ~3 MB file as a base64 data URL (≈ 4/3 of the file),
 * under Vercel's 4.5 MB request limit and Claude's 5 MB image limit. Photos are
 * shrunk in the browser before sending.
 */
const MAX_DATA_URL_CHARS = 4_200_000;

const bodySchema = z
  .object({
    mode: z.enum(["upload", "coach"]),
    text: z.string().trim().max(20_000).optional(),
    /** data:image/...;base64,... or data:application/pdf;base64,... */
    file: z.string().max(MAX_DATA_URL_CHARS, "That file is too big. Try a smaller photo or PDF (under 3 MB).").optional(),
  })
  .refine((b) => Boolean(b.text) || Boolean(b.file), { message: "Add a file or some text." });

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

/**
 * Reads an uploaded plan (photo, screenshot, PDF or text), or a description for
 * the Coach to build from, into a program draft. Nothing is saved here: the
 * user reviews the draft first.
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
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, 400);
  const { mode, text, file } = parsed.data;

  const block = file ? fileBlock(file) : null;
  if (file && !block) return json({ error: "Upload a photo (JPG, PNG, WebP) or a PDF." }, 400);

  const { data: prefRows } = await supabase.from("user_preferences").select("key, value").eq("user_id", user.id);
  const prefs = prefRows ?? [];
  const profile = readProfile(prefs);
  const profileForAi = {
    ...describeProfileForAi(profile, calendarDateIn(new Date())),
    goal: prefs.find((p) => p.key === "goal")?.value ?? "unknown",
    goalPace: describeGoalPace(readGoalPace(prefs)),
    weightUnit: profile.goalWeightUnit ?? "unknown",
  };

  try {
    const result = await callCoachClaudeWithTools({
      system: buildProgramSystemPrompt(mode),
      messages: [
        {
          role: "user",
          content: [...(block ? [block] : []), { type: "text", text: buildProgramUserText(profileForAi, text ?? null) }],
        },
      ],
      tools: [],
      maxTokens: 8192,
      temperature: 0.2,
    });
    const draft = programDraftSchema.safeParse(extractJson(result.text));
    if (!draft.success) {
      return json({ error: "Couldn't read that plan. Try a clearer photo, or paste the text." }, 422);
    }
    return json({ draft: draft.data });
  } catch (e) {
    console.error("workout-program/parse: Claude call failed", e);
    return json({ error: "The Coach couldn't read that right now. Try again in a minute." }, 502);
  }
}
