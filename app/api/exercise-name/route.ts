import { NextResponse } from "next/server";
import { z } from "zod";

import { callCoachClaudeChat } from "@/lib/coach-chat";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ name: z.string().trim().min(1).max(80) });

const SYSTEM = [
  "You turn what a lifter typed into the standard name of that exercise (equipment + movement, title case),",
  'e.g. "db rdl" → "Dumbbell Romanian Deadlift", "pullups" → "Pull-Up", "front squat" → "Front Squat".',
  "Fix spelling. Keep the user's equipment and variation; do not change it into a different exercise.",
  "If it is not an exercise, reply with exactly what was typed.",
  "Reply with ONLY the name, no other text.",
].join(" ");

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

/**
 * POST { name }: the standard name for an exercise the user typed that isn't
 * in the exercise list (Phase 4.1, "+ Add superset"). Nothing is saved here.
 * If the lookup fails, the typed name comes back so adding never gets stuck.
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
  if (!parsed.success) return json({ error: "Type an exercise name (up to 80 characters)." }, 400);
  const typed = parsed.data.name;

  try {
    const reply = await callCoachClaudeChat({ system: SYSTEM, messages: [{ role: "user", content: typed }], timeoutMs: 15_000 });
    const name = reply.split("\n")[0]!.replace(/^["'`]+|["'`.]+$/g, "").trim();
    if (!name || name.length > 80) return json({ name: typed, standardized: false });
    return json({ name, standardized: name !== typed });
  } catch {
    return json({ name: typed, standardized: false });
  }
}
