import { normalizeExerciseName } from "@/lib/workouts/youtube";

/**
 * Which program day is next (Phase 3): the first training day after the last
 * one trained, in order, wrapping around. Rest days are skipped here (they are
 * never logged, so they can't hold the rotation). With no history, the first
 * training day. Returns null when the program has no training days.
 */
export function nextTrainingPosition(trainingPositions: readonly number[], lastTrainedPosition: number | null): number | null {
  const sorted = [...trainingPositions].sort((a, b) => a - b);
  if (!sorted.length) return null;
  if (lastTrainedPosition === null) return sorted[0];
  return sorted.find((p) => p > lastTrainedPosition) ?? sorted[0];
}

export type HistoryRow = {
  sessionId: string;
  loggedAt: string;
  exerciseName: string;
  setNumber: number | null;
  sets: number;
  reps: number;
  weight: number | null;
};

/**
 * The sets of an exercise from the most recent earlier session that did it,
 * as one row per set. Older aggregated rows (e.g. "3 sets × 10") expand to
 * that many sets. Sessions in `excludeSessionId` (today's) are skipped.
 */
export function lastTimeSets(
  history: readonly HistoryRow[],
  exerciseName: string,
  excludeSessionId?: string | null
): { setNumber: number; reps: number; weight: number | null }[] {
  const key = normalizeExerciseName(exerciseName);
  const rows = history.filter(
    (h) => normalizeExerciseName(h.exerciseName) === key && h.sessionId !== excludeSessionId
  );
  if (!rows.length) return [];
  const latest = rows.reduce((a, b) => (b.loggedAt > a.loggedAt ? b : a));
  const ofSession = rows.filter((r) => r.sessionId === latest.sessionId);
  const out: { setNumber: number; reps: number; weight: number | null }[] = [];
  const perSet = ofSession.filter((r) => r.setNumber !== null).sort((a, b) => a.setNumber! - b.setNumber!);
  for (const r of perSet) out.push({ setNumber: r.setNumber!, reps: r.reps, weight: r.weight });
  for (const r of ofSession.filter((x) => x.setNumber === null)) {
    for (let i = 0; i < Math.max(1, r.sets); i++) out.push({ setNumber: out.length + 1, reps: r.reps, weight: r.weight });
  }
  return out;
}

/** Every earlier set of an exercise (for personal records). */
export function allSets(history: readonly HistoryRow[], exerciseName: string, excludeSessionId?: string | null) {
  const key = normalizeExerciseName(exerciseName);
  return history
    .filter((h) => normalizeExerciseName(h.exerciseName) === key && h.sessionId !== excludeSessionId)
    .map((h) => ({ reps: h.reps, weight: h.weight }));
}
