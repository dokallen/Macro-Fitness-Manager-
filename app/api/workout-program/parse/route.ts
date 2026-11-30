import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { z } from "zod";

import { callCoachClaudeWithTools, type ClaudeContentBlock } from "@/lib/coach-chat";
import { describeGoalPace, readGoalPace } from "@/lib/coaching/goal-pace";
import { calendarDateIn, describeProfileForAi, readProfile } from "@/lib/profile/profile";
import type { Json } from "@/lib/types";
import { programDraftSchema } from "@/lib/workouts/program-schema";
import {
  buildProgramSystemPrompt,
  buildProgramUserText,
  expandProgramReply,
  extractJson,
  fileBlock,
} from "@/lib/workouts/program-prompt";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { userTokenClient } from "@/lib/supabase/user-token-client";

export const dynamic = "force-dynamic";
/** Reading runs in the background after the reply; this is how long it may take (Hobby maximum). */
export const maxDuration = 300;

/** A read still "reading" after this long has died (past maxDuration plus slack). */
const READ_STALE_MS = 330_000;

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

type Client = NonNullable<Awaited<ReturnType<typeof userTokenClient>>>;

/**
 * The reading itself: asks the Coach, checks the reply, and stores the result
 * on the read row. Never throws: every outcome ends as "ready" or "failed".
 */
async function runRead(
  supabase: Client,
  readId: string,
  mode: "upload" | "coach",
  block: ClaudeContentBlock | null,
  userText: string
): Promise<void> {
  const started = Date.now();
  let status: "ready" | "failed" = "failed";
  let draft: Json | null = null;
  let error = "";
  let replyChars = 0;
  try {
    const result = await callCoachClaudeWithTools({
      system: buildProgramSystemPrompt(mode),
      messages: [{ role: "user", content: [...(block ? [block] : []), { type: "text", text: userText }] }],
      tools: [],
      maxTokens: 8192,
      temperature: 0.2,
    });
    replyChars = result.text.length;
    const parsed = programDraftSchema.safeParse(expandProgramReply(extractJson(result.text)));
    if (parsed.success) {
      status = "ready";
      draft = parsed.data as unknown as Json;
    } else {
      error = "Couldn't read that plan. Try a clearer photo, or paste the text.";
    }
  } catch (e) {
    console.error("workout-program/parse: Claude call failed", e);
    error = "The Coach couldn't read that right now. Try again in a minute.";
  }
  const durationMs = Date.now() - started;
  console.log(
    JSON.stringify({ event: "workout-program/parse", mode, input: block?.type ?? "text", status, durationMs, replyChars })
  );
  const { error: upErr } = await supabase
    .from("workout_program_reads")
    .update({ status, draft, error, duration_ms: durationMs, updated_at: new Date().toISOString() })
    .eq("id", readId)
    .eq("status", "reading");
  if (upErr) console.error("workout-program/parse: couldn't store the result", upErr.message);
}

/**
 * POST: starts reading an uploaded plan (photo, screenshot, PDF or text), or a
 * description for the Coach to build from. Replies at once with the read's id;
 * the reading carries on in the background (Phase 4.2) and its result waits in
 * workout_program_reads until the user reviews it. Nothing is saved as a
 * program here.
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

  // The background job gets its own client (the request's cookies are gone by then).
  const background = await userTokenClient(supabase);
  if (!background) return json({ error: "Your sign-in expired. Sign in again and retry." }, 401);

  // A new read replaces any earlier one.
  const { error: delErr } = await supabase.from("workout_program_reads").delete().eq("user_id", user.id);
  if (delErr) return json({ error: delErr.message }, 500);
  const { data: row, error: insErr } = await supabase
    .from("workout_program_reads")
    .insert({ user_id: user.id, mode, status: "reading" })
    .select("id")
    .single();
  if (insErr || !row) return json({ error: insErr?.message ?? "Couldn't start reading." }, 500);

  waitUntil(runRead(background, row.id, mode, block, buildProgramUserText(profileForAi, text ?? null)));
  return json({ readId: row.id, status: "reading" }, 202);
}

/**
 * GET: the user's latest read: { status: "none" | "reading" | "ready" |
 * "failed", draft?, error?, startedAt? }. A read stuck "reading" past the time
 * limit is marked failed.
 */
export async function GET() {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  const { data: row, error } = await supabase
    .from("workout_program_reads")
    .select("id, mode, status, draft, error, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!row) return json({ status: "none" });

  if (row.status === "reading" && Date.now() - new Date(row.created_at).getTime() > READ_STALE_MS) {
    const message = "Reading took too long and stopped. Try again, or paste just the workout part.";
    await supabase
      .from("workout_program_reads")
      .update({ status: "failed", error: message })
      .eq("id", row.id)
      .eq("status", "reading");
    return json({ id: row.id, mode: row.mode, status: "failed", error: message, startedAt: row.created_at });
  }
  if (row.status === "ready") {
    const draft = programDraftSchema.safeParse(row.draft);
    if (!draft.success) return json({ id: row.id, mode: row.mode, status: "failed", error: "Couldn't read that plan.", startedAt: row.created_at });
    return json({ id: row.id, mode: row.mode, status: "ready", draft: draft.data, startedAt: row.created_at });
  }
  return json({ id: row.id, mode: row.mode, status: row.status, error: row.error, startedAt: row.created_at });
}

/**
 * DELETE ?id=…: clears that read (start over, or a failure was shown), so a
 * late call can't remove a newer read. Without an id, clears all the user's reads.
 */
export async function DELETE(req: Request) {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);
  const id = new URL(req.url).searchParams.get("id");
  let q = supabase.from("workout_program_reads").delete().eq("user_id", user.id);
  if (id) q = q.eq("id", id);
  const { error } = await q;
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true });
}
