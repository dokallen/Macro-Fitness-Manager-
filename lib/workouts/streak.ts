import { addDays, daysBetween, weekdayOf } from "@/lib/coaching/ymd";

/**
 * Weekly-goal streak (Phase 3). The user sets how many days a week they want
 * to work out. A week (Monday–Sunday, the user's local dates) succeeds once it
 * has that many days with a logged workout. Rest days never break anything; only
 * a finished week that missed the goal resets the streak. The current week
 * counts as soon as it reaches the goal and never counts against the streak.
 */
export const WORKOUT_GOAL_KEY = "profile_workout_days_per_week";

export function readWeeklyGoal(prefs: readonly { key: string; value: string | null }[]): number | null {
  const v = prefs.find((p) => p.key === WORKOUT_GOAL_KEY)?.value?.trim();
  const n = v ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 7 ? n : null;
}

/** Monday of the week containing a date. */
export function weekStartOf(ymd: string): string {
  return addDays(ymd, -((weekdayOf(ymd) + 6) % 7));
}

export type WeeklyStreak = {
  goal: number;
  /** Days with a workout so far this week. */
  thisWeek: number;
  thisWeekDone: boolean;
  /** Consecutive successful weeks, including this week once it succeeds. */
  streakWeeks: number;
};

export function weeklyStreak(workoutDays: readonly string[], goal: number, today: string): WeeklyStreak {
  const perWeek = new Map<string, Set<string>>();
  for (const d of workoutDays) {
    if (d > today) continue;
    const w = weekStartOf(d);
    if (!perWeek.has(w)) perWeek.set(w, new Set());
    perWeek.get(w)!.add(d);
  }
  const current = weekStartOf(today);
  const count = (w: string) => perWeek.get(w)?.size ?? 0;
  const thisWeek = count(current);
  let streak = thisWeek >= goal ? 1 : 0;
  // Walk back through finished weeks until one missed the goal.
  let w = addDays(current, -7);
  const earliest = Array.from(perWeek.keys()).sort()[0];
  while (earliest && daysBetween(earliest, w) >= 0 && count(w) >= goal) {
    streak++;
    w = addDays(w, -7);
  }
  return { goal, thisWeek, thisWeekDone: thisWeek >= goal, streakWeeks: streak };
}

/** "This week 2/4 · 3-week streak 🔥" */
export function streakLine(s: WeeklyStreak): string {
  const week = `This week ${s.thisWeek}/${s.goal}${s.thisWeekDone ? " ✓" : ""}`;
  const streak = s.streakWeeks ? ` · ${s.streakWeeks}-week streak${s.streakWeeks >= 2 ? " 🔥" : ""}` : "";
  return week + streak;
}
