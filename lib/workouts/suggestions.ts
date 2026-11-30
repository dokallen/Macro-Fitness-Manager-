import { normalizeExerciseName } from "@/lib/workouts/youtube";

/**
 * Coach's exercise picks (Phase 4.3): partners for a superset, exercises that
 * can replace one, or exercises to add to a day. Pure helpers: the prompt,
 * the cache key and reading the reply.
 */
export type SuggestionPurpose = "superset" | "swap" | "add";
export type ExerciseSuggestion = { name: string; reason: string };

export const MAX_SUGGESTIONS = 6;

/** Cache key: the same exercise (or day) gets the same picks. */
export function suggestionKey(anchor: string): string {
  return normalizeExerciseName(anchor).slice(0, 200);
}

export function buildSuggestionSystemPrompt(): string {
  return [
    "You are a strength coach suggesting exercises.",
    "Use standard, specific exercise names (equipment + movement, e.g. \"Cable Chest Fly\", \"Seated Cable Row\").",
    "Prefer common gym exercises. Never repeat an exercise the user already has that day.",
    `Reply with ONLY a JSON array of up to ${MAX_SUGGESTIONS} items: [{"name": string, "reason": string}], reason at most 6 words. No other text.`,
  ].join("\n");
}

export function buildSuggestionRequest(input: {
  purpose: SuggestionPurpose;
  anchor: string;
  focus?: string;
  dayExercises: readonly string[];
  profile: Record<string, string | number>;
}): string {
  const day = input.dayExercises.length ? `Already that day: ${input.dayExercises.map((n) => JSON.stringify(n)).join(", ")}.` : "";
  const ask =
    input.purpose === "superset"
      ? `Suggest 5 exercises to superset with ${JSON.stringify(input.anchor)}: 2 or 3 for the same muscle (a finisher) and 2 for the opposite muscle (so one rests while the other works). Start each reason with "Same muscle:" or "Opposite muscle:".`
      : input.purpose === "swap"
        ? `Suggest 5 exercises that could replace ${JSON.stringify(input.anchor)}: same muscle and movement, with different equipment or angle (e.g. dumbbell vs barbell vs machine).`
        : `Suggest 5 exercises to add to a training day called ${JSON.stringify(input.anchor)}${input.focus ? ` (focus: ${JSON.stringify(input.focus)})` : ""} that fit what it trains.`;
  return [`User profile (JSON): ${JSON.stringify(input.profile)}`, ask, day].filter(Boolean).join("\n\n");
}

/** Reads the Coach's reply; anything malformed is dropped. */
export function parseSuggestions(reply: string): ExerciseSuggestion[] {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(reply);
  const raw = (fenced?.[1] ?? reply).trim();
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: ExerciseSuggestion[] = [];
  for (const item of list) {
    const name = typeof item?.name === "string" ? item.name.trim().slice(0, 80) : "";
    const reason = typeof item?.reason === "string" ? item.reason.trim().slice(0, 80) : "";
    const key = normalizeExerciseName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, reason });
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

/** Stored picks, read back safely. */
export function readStoredSuggestions(v: unknown): ExerciseSuggestion[] {
  return parseSuggestions(JSON.stringify(Array.isArray(v) ? v : []));
}
