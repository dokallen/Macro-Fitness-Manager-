/**
 * Progression rule (Phase 3): double progression. Each exercise has a rep
 * range. Build reps at a weight; once every set reaches the top of the range,
 * add the plan's increment and start again at the bottom. The numbers come from
 * the user's own last session, never from a guess.
 */
export type ExerciseTarget = {
  targetSets: number;
  repMin: number;
  repMax: number;
  /** Weight to add once every set hits repMax; null for bodyweight/no load. */
  increment: number | null;
  /** Starting weight when there is no history; null = find it in the first session. */
  startWeight: number | null;
  weightUnit: string;
};

export type LoggedSet = { setNumber: number; reps: number; weight: number | null };

export type SuggestedSet = { setNumber: number; targetReps: number; weight: number | null };

export type Suggestion = {
  sets: SuggestedSet[];
  /** Why, in plain words. */
  note: string;
  /** True when this session adds weight. */
  increased: boolean;
};

const round = (n: number) => Math.round(n * 100) / 100;

export function suggestNext(t: ExerciseTarget, last: readonly LoggedSet[]): Suggestion {
  const n = t.targetSets;
  const make = (weight: number | null, reps: (i: number) => number): SuggestedSet[] =>
    Array.from({ length: n }, (_, i) => ({ setNumber: i + 1, targetReps: reps(i), weight }));

  const sorted = [...last].sort((a, b) => a.setNumber - b.setNumber);
  if (!sorted.length) {
    return {
      sets: make(t.startWeight, () => t.repMin),
      note:
        t.startWeight === null
          ? `First time: pick a weight you can do for ${t.repMin}–${t.repMax} reps with good form.`
          : `First time: start at ${t.startWeight} ${t.weightUnit} for ${t.repMin}–${t.repMax} reps.`.replace("  ", " "),
      increased: false,
    };
  }

  const weights = sorted.map((s) => s.weight).filter((w): w is number => w !== null);
  const working = weights.length ? Math.max(...weights) : null;
  const atWorking = sorted.filter((s) => s.weight === working);
  const allTop = atWorking.length >= n && atWorking.slice(0, n).every((s) => s.reps >= t.repMax);

  if (allTop && working !== null && t.increment !== null) {
    const next = round(working + t.increment);
    return {
      sets: make(next, () => t.repMin),
      note: `You hit ${t.repMax} reps on every set last time: add ${t.increment} ${t.weightUnit} and build back up from ${t.repMin}.`.replace("  ", " "),
      increased: true,
    };
  }

  // Same weight; aim for one more rep per set, up to the top of the range.
  const repsAt = (i: number) => {
    const prev = atWorking[i]?.reps ?? sorted[i]?.reps ?? t.repMin;
    return Math.min(t.repMax, Math.max(t.repMin, prev + 1));
  };
  return {
    sets: make(working, repsAt),
    note: allTop
      ? `You hit ${t.repMax} reps on every set: aim for more reps or a harder variation.`
      : `Same weight as last time; beat it by a rep where you can (top of range: ${t.repMax}).`,
    increased: false,
  };
}
