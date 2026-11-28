/**
 * Plain-English line for a planned exercise (Phase 3.11), e.g.
 * "4 sets of 6–8 · rest 90s · +5 lbs when every set hits 8" or
 * "3 sets: 10 × 135, 8 × 155, 6 × 175 lbs · rest 90s".
 */
import type { SetTarget } from "@/lib/workouts/program-schema";

export type SummaryInput = {
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number | null;
  increment: number | null;
  weightUnit: string;
  setTargets: readonly SetTarget[] | null;
};

/** Reads a stored set_targets value; anything malformed counts as none. */
export function parseSetTargets(v: unknown): SetTarget[] | null {
  if (!Array.isArray(v) || !v.length) return null;
  const out: SetTarget[] = [];
  for (const s of v) {
    const reps = (s as { reps?: unknown })?.reps;
    const weight = (s as { weight?: unknown })?.weight;
    if (typeof reps !== "number" || !Number.isInteger(reps) || reps < 1) return null;
    if (weight !== null && (typeof weight !== "number" || weight < 0)) return null;
    out.push({ reps, weight: weight as number | null });
  }
  return out;
}

export function exerciseSummary(e: SummaryInput): string {
  const unit = e.weightUnit ? ` ${e.weightUnit}` : "";
  const parts: string[] = [];
  if (e.setTargets?.length) {
    const sets = e.setTargets.map((s) => (s.weight === null ? `${s.reps}` : `${s.reps} × ${s.weight}`)).join(", ");
    parts.push(`${e.setTargets.length} set${e.setTargets.length === 1 ? "" : "s"}: ${sets}${e.setTargets.some((s) => s.weight !== null) ? unit : ""}`);
  } else {
    const reps = e.repMin === e.repMax ? `${e.repMin}` : `${e.repMin}–${e.repMax}`;
    parts.push(`${e.sets} set${e.sets === 1 ? "" : "s"} of ${reps}`);
  }
  if (e.restSeconds) parts.push(`rest ${e.restSeconds}s`);
  if (e.increment) {
    parts.push(
      e.setTargets?.length
        ? `+${e.increment}${unit} when every set hits its reps`
        : `+${e.increment}${unit} when every set hits ${e.repMax}`
    );
  }
  return parts.join(" · ");
}
