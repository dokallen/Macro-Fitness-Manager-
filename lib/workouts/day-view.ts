import { parseSetTargets } from "@/lib/workouts/exercise-summary";
import type { SetTarget } from "@/lib/workouts/program-schema";
import type { ExtraExercise } from "@/lib/workouts/superset";

/** A plan exercise as stored. */
export type PlanExercise = {
  id: string;
  day_id: string;
  position: number;
  name: string;
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rest_seconds: number | null;
  increment: number | null;
  start_weight: number | null;
  weight_unit: string;
  notes: string;
  set_targets: unknown;
  superset_group: number | null;
  alternates: string[];
};

/** An exercise as the workout page shows it: from the plan, or added for today only. */
export type DayExercise = {
  id: string;
  name: string;
  targetSets: number;
  repMin: number;
  repMax: number;
  restSeconds: number | null;
  increment: number | null;
  startWeight: number | null;
  weightUnit: string;
  notes: string;
  setTargets: SetTarget[] | null;
  /** Exercises with the same group are one superset; null = on its own. */
  group: string | null;
  /** Added to today's workout only (not in the plan). */
  extra: boolean;
  /** The versions to pick from each week (Phase 4.3): the plan's name first. One = no choice. */
  options: string[];
};

/** Id the page uses for an exercise added for today only. */
export const extraId = (key: string) => `x:${key}`;

/**
 * A day's exercises in order (Phase 4.1): the plan's, then the ones added for
 * today only, each joined to the superset of the exercise it was added under.
 */
export function dayExercises(plan: readonly PlanExercise[], dayId: string, extras: readonly ExtraExercise[]): DayExercise[] {
  const out: DayExercise[] = plan
    .filter((e) => e.day_id === dayId)
    .sort((a, b) => a.position - b.position)
    .map((e) => ({
      id: e.id,
      name: e.name,
      targetSets: e.target_sets,
      repMin: e.rep_min,
      repMax: e.rep_max,
      restSeconds: e.rest_seconds,
      increment: e.increment,
      startWeight: e.start_weight,
      weightUnit: e.weight_unit,
      notes: e.notes,
      setTargets: parseSetTargets(e.set_targets),
      group: e.superset_group === null ? null : `g${e.superset_group}`,
      extra: false,
      options: [e.name, ...(e.alternates ?? []).filter((a) => a !== e.name)],
    }));
  const groupOf = new Map<string, string | null>(out.map((e) => [e.id, e.group]));
  for (const x of extras) {
    const id = extraId(x.key);
    let group: string | null = null;
    if (groupOf.has(x.anchor)) {
      group = groupOf.get(x.anchor) ?? `x:${x.anchor}`;
      groupOf.set(x.anchor, group);
    }
    groupOf.set(id, group);
    out.push({
      id,
      name: x.name,
      targetSets: x.sets,
      repMin: x.reps,
      repMax: x.reps,
      restSeconds: null,
      increment: null,
      startWeight: x.weight,
      weightUnit: x.unit,
      notes: "",
      setTargets: null,
      group,
      extra: true,
      options: [x.name],
    });
  }
  return out.map((e) => ({ ...e, group: groupOf.get(e.id) ?? null }));
}

/**
 * The version of an exercise to do this program week (Phase 4.3): the one
 * locked in for the week, else the one picked on screen, else the next one
 * after last week's (the plan says to switch week to week), else the first.
 */
export function weekChoice(
  options: readonly string[],
  locked: string | undefined,
  picked: string | undefined,
  lastWeek: string | undefined
): string {
  if (locked) return locked;
  if (picked && options.includes(picked)) return picked;
  const i = lastWeek ? options.indexOf(lastWeek) : -1;
  if (i >= 0 && options.length > 1) return options[(i + 1) % options.length]!;
  return options[0] ?? "";
}

/** The plan exercise an added exercise ultimately hangs off (following added-under-added). */
export function planAnchor(anchor: string, extras: readonly ExtraExercise[]): string | null {
  const seen = new Set<string>();
  let cur = anchor;
  while (cur.startsWith("x:")) {
    if (seen.has(cur)) return null;
    seen.add(cur);
    const x = extras.find((e) => extraId(e.key) === cur);
    if (!x) return null;
    cur = x.anchor;
  }
  return cur;
}
