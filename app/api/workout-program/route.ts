import { NextResponse } from "next/server";

import type { Json } from "@/lib/types";
import { saveProgramSchema } from "@/lib/workouts/program-schema";
import { normalizeSupersets } from "@/lib/workouts/superset";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

/**
 * Saves a reviewed program as the user's active program. A program is locked
 * for its length: replacing an active one early needs the user's reason.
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
  const parsed = saveProgramSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "Invalid program" }, 400);
  const { draft, source, lengthWeeks, startDate, replaceReason } = parsed.data;
  if (!draft.days.some((d) => !d.isRest && (d.exercises.length || d.cardio))) {
    return json({ error: "The program needs at least one training day with exercises." }, 400);
  }
  const empty = draft.days.find((d) => !d.isRest && !d.cardio && !d.exercises.length);
  if (empty) return json({ error: `"${empty.name}" has no exercises. Add some or mark it as a rest day.` }, 400);

  const { data: active, error: activeErr } = await supabase
    .from("workout_programs")
    .select("id, name, start_date, length_weeks")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (activeErr) return json({ error: activeErr.message }, 500);
  // Finished = its last week is over by the new start date (the user's today).
  const finished = active ? daysBetween(active.start_date, startDate) >= active.length_weeks * 7 : false;
  if (active && !finished && !replaceReason) {
    return json({ error: `"${active.name}" is still running. Give a reason to replace it.`, needsReason: true }, 409);
  }

  const now = new Date().toISOString();
  if (active) {
    const { error } = await supabase
      .from("workout_programs")
      .update(
        finished
          ? { status: "completed", end_reason: "Finished", updated_at: now }
          : { status: "archived", end_reason: `Replaced early: ${replaceReason}`, updated_at: now }
      )
      .eq("id", active.id)
      .eq("user_id", user.id);
    if (error) return json({ error: error.message }, 500);
  }

  // Put the old program back as it was if anything below fails.
  const restoreOld = async () => {
    if (!active) return;
    await supabase
      .from("workout_programs")
      .update({ status: "active", end_reason: "", updated_at: now })
      .eq("id", active.id)
      .eq("user_id", user.id);
  };

  const { data: program, error: progErr } = await supabase
    .from("workout_programs")
    .insert({
      user_id: user.id,
      name: draft.name,
      description: draft.description,
      source,
      start_date: startDate,
      length_weeks: lengthWeeks,
      progression_note: draft.progressionNote,
    })
    .select("id")
    .single();
  if (progErr || !program) {
    await restoreOld();
    return json({ error: progErr?.message ?? "Could not save the program." }, 500);
  }

  // Days and exercises. If anything fails, remove the program (cascades) so no half plan is left.
  const fail = async (message: string) => {
    await supabase.from("workout_programs").delete().eq("id", program.id).eq("user_id", user.id);
    await restoreOld();
    return json({ error: message }, 500);
  };
  const { data: days, error: dayErr } = await supabase
    .from("workout_program_days")
    .insert(
      draft.days.map((d, i) => ({
        program_id: program.id,
        position: i + 1,
        name: d.name,
        focus: d.focus,
        is_rest: d.isRest,
        // Cardio days keep their plan; rest days have none (Phase 4.4).
        cardio: d.isRest ? null : ((d.cardio ?? null) as unknown as Json),
      }))
    )
    .select("id, position");
  if (dayErr || !days) return fail(dayErr?.message ?? "Could not save the days.");
  const dayId = new Map(days.map((d) => [d.position, d.id]));
  const exercises = draft.days.flatMap((d, i) =>
    d.isRest
      ? []
      : normalizeSupersets(d.cardio ? [] : d.exercises).map((e, j) => ({
          day_id: dayId.get(i + 1)!,
          position: j + 1,
          name: e.name,
          // Per-set targets decide the set count and rep range when given.
          target_sets: e.setTargets?.length ?? e.sets,
          rep_min: e.setTargets ? Math.min(...e.setTargets.map((s) => s.reps)) : e.repMin,
          rep_max: e.setTargets ? Math.max(...e.setTargets.map((s) => s.reps)) : e.repMax,
          set_targets: e.setTargets ?? null,
          rest_seconds: e.restSeconds,
          increment: e.increment,
          start_weight: e.startWeight,
          weight_unit: e.weightUnit,
          notes: e.notes,
          superset_group: e.supersetGroup,
          alternates: e.alternates,
        }))
  );
  if (exercises.length) {
    const { error: exErr } = await supabase.from("workout_program_exercises").insert(exercises);
    if (exErr) return fail(exErr.message);
  }
  // The read it came from has done its job (Phase 4.2). Not fatal if this fails.
  await supabase.from("workout_program_reads").delete().eq("user_id", user.id);
  return json({ programId: program.id });
}
