/**
 * Personal records (Phase 3), per exercise: the heaviest weight lifted, and
 * the most reps at each weight. A set is a record when it beats one of these.
 */
export type HistorySet = { reps: number; weight: number | null };

export type Records = { maxWeight: number | null; maxRepsAtWeight: Map<string, number>; count: number };

const key = (w: number | null) => (w === null ? "bw" : String(w));

export function buildRecords(history: readonly HistorySet[]): Records {
  let maxWeight: number | null = null;
  const maxRepsAtWeight = new Map<string, number>();
  for (const s of history) {
    if (s.weight !== null && (maxWeight === null || s.weight > maxWeight)) maxWeight = s.weight;
    const k = key(s.weight);
    maxRepsAtWeight.set(k, Math.max(maxRepsAtWeight.get(k) ?? 0, s.reps));
  }
  return { maxWeight, maxRepsAtWeight, count: history.length };
}

export type RecordKind = "weight" | "reps" | null;

/** Is this set a new record? Never on the very first set of an exercise. */
export function recordFor(set: HistorySet, records: Records): RecordKind {
  if (records.count === 0) return null;
  if (set.weight !== null && records.maxWeight !== null && set.weight > records.maxWeight) return "weight";
  const prev = records.maxRepsAtWeight.get(key(set.weight));
  if (prev !== undefined && set.reps > prev) return "reps";
  return null;
}
