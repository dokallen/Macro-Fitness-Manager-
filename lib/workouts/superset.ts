/**
 * Supersets (Phase 4.1): exercises done back to back as one block
 * (A1, B1, A2, B2, ...), with the rest after each full round.
 */

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A, B, C... for the members of a superset. */
export function supersetLetter(i: number): string {
  return LETTERS[i] ?? String(i + 1);
}

type Grouped = { supersetGroup: number | null };

/**
 * Cleans the superset groups of a day's exercises: a group with one member is
 * no superset (null), and groups are numbered 1, 2, 3... in order.
 */
export function normalizeSupersets<T extends Grouped>(list: readonly T[]): T[] {
  const counts = new Map<number, number>();
  for (const e of list) if (e.supersetGroup !== null) counts.set(e.supersetGroup, (counts.get(e.supersetGroup) ?? 0) + 1);
  const renumber = new Map<number, number>();
  return list.map((e) => {
    const g = e.supersetGroup;
    if (g === null || (counts.get(g) ?? 0) < 2) return g === null ? e : { ...e, supersetGroup: null };
    if (!renumber.has(g)) renumber.set(g, renumber.size + 1);
    const n = renumber.get(g)!;
    return n === g ? e : { ...e, supersetGroup: n };
  });
}

/**
 * Pairs exercise `i` with exercise `j` as a superset (joining j's superset if
 * it has one), or takes `i` out of its superset when `j` is null.
 */
export function linkSuperset<T extends Grouped>(list: readonly T[], i: number, j: number | null): T[] {
  if (!list[i] || (j !== null && (!list[j] || j === i))) return [...list];
  if (j === null) return normalizeSupersets(list.map((e, k) => (k === i ? { ...e, supersetGroup: null } : e)));
  const target = list[j]!.supersetGroup ?? nextGroup(list.map((e) => e.supersetGroup));
  return normalizeSupersets(list.map((e, k) => (k === i || k === j ? { ...e, supersetGroup: target } : e)));
}

/** The next unused group number. */
export function nextGroup(groups: readonly (number | null)[]): number {
  return Math.max(0, ...groups.map((g) => g ?? 0)) + 1;
}

/**
 * Splits a day's exercises (in order) into blocks: a superset's members are
 * shown together where its first member is; anything else on its own.
 */
export function buildBlocks<T extends { group: string | null }>(ordered: readonly T[]): T[][] {
  const counts = new Map<string, number>();
  for (const e of ordered) if (e.group) counts.set(e.group, (counts.get(e.group) ?? 0) + 1);
  const blocks: T[][] = [];
  const byGroup = new Map<string, T[]>();
  for (const e of ordered) {
    if (!e.group || (counts.get(e.group) ?? 0) < 2) {
      blocks.push([e]);
      continue;
    }
    const block = byGroup.get(e.group);
    if (block) block.push(e);
    else {
      const b = [e];
      byGroup.set(e.group, b);
      blocks.push(b);
    }
  }
  return blocks;
}

/**
 * The rows of a superset in the order they're done: round 1 of every member,
 * then round 2... A member with fewer sets drops out of the later rounds.
 */
export function supersetRows(counts: readonly number[]): { member: number; setNumber: number }[] {
  const rows: { member: number; setNumber: number }[] = [];
  const rounds = Math.max(0, ...counts);
  for (let r = 1; r <= rounds; r++) {
    counts.forEach((c, m) => {
      if (r <= c) rows.push({ member: m, setNumber: r });
    });
  }
  return rows;
}

/** A round is done when every member that has that set has logged it. */
export function roundDone(counts: readonly number[], logged: readonly (readonly number[])[], round: number): boolean {
  return counts.every((c, m) => round > c || (logged[m] ?? []).includes(round));
}

/** An exercise added to one workout only (stored on the session). */
export type ExtraExercise = {
  key: string;
  name: string;
  sets: number;
  reps: number;
  weight: number | null;
  unit: string;
  /** The exercise it's paired with: a plan exercise id or another extra's key. */
  anchor: string;
};

/** Reads a session's stored extra exercises; malformed entries are skipped. */
export function parseExtras(v: unknown): ExtraExercise[] {
  if (!Array.isArray(v)) return [];
  const out: ExtraExercise[] = [];
  for (const raw of v) {
    const x = raw as Partial<ExtraExercise> | null;
    if (
      !x ||
      typeof x.key !== "string" ||
      typeof x.name !== "string" ||
      !x.name.trim() ||
      typeof x.anchor !== "string" ||
      !Number.isInteger(x.sets) ||
      (x.sets as number) < 1 ||
      !Number.isInteger(x.reps) ||
      (x.reps as number) < 1 ||
      !(x.weight === null || (typeof x.weight === "number" && x.weight >= 0))
    ) {
      continue;
    }
    out.push({
      key: x.key,
      name: x.name.trim(),
      sets: x.sets as number,
      reps: x.reps as number,
      weight: x.weight,
      unit: typeof x.unit === "string" ? x.unit : "",
      anchor: x.anchor,
    });
  }
  return out;
}
