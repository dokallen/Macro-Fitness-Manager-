import { normalizeExerciseName } from "@/lib/workouts/youtube";

/**
 * Exercise name suggestions while typing (Phase 4.1). `names` is the user's own
 * exercises first, then the exercise library. Every word typed must appear;
 * names that start with what was typed come first. No duplicates.
 */
export function suggestExercises(query: string, names: readonly string[], limit = 8): string[] {
  const q = normalizeExerciseName(query);
  if (!q) return [];
  const words = q.split(" ");
  const seen = new Set<string>();
  const starts: string[] = [];
  const contains: string[] = [];
  for (const name of names) {
    const key = normalizeExerciseName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (!words.every((w) => key.includes(w))) continue;
    (key.startsWith(q) ? starts : contains).push(name);
  }
  return [...starts, ...contains].slice(0, limit);
}

/** The listed name that matches what was typed (ignoring case and punctuation), if any. */
export function knownExercise(query: string, names: readonly string[]): string | null {
  const q = normalizeExerciseName(query);
  if (!q) return null;
  return names.find((n) => normalizeExerciseName(n) === q) ?? null;
}
