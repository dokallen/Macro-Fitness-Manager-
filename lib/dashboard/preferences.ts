/** Keys stored in user_preferences that are not macro targets from onboarding. */
export const NON_MACRO_PREFERENCE_KEYS = new Set([
  "goal",
  // Onboarding's free-text note for the Coach (shown to the Coach, never a target).
  "coach_note",
  "recommended_goal_timeframe",
  "recommended_workout_frequency",
  "weekly_plan_suggestion",
  "progress_metric_keys",
  "body_metric_keys",
  "body_weighin_notes",
  "chosen_coach_id",
  "program_start",
  "mf_coach_rules",
  "water_goal_oz",
  "meal_plan_favorites",
  "meal_plan_dislikes",
  "meal_plan_rotation_day",
  "meal_plan_needs_rotation",
  "notification_morning_time",
  "notification_workout_reminder",
  "notification_midday_time",
  "notification_evening_time",
  "notification_streaks",
  "notification_meal_rotation",
  "notification_morning_enabled",
  "notification_workout_enabled",
  "notification_midday_enabled",
  "notification_evening_enabled",
  "push_subscription",
  "notification_timezone",
]);

/**
 * Key prefixes stored in user_preferences that are never macro targets.
 * - `notification_last_sent_<type>` holds a YYYY-MM-DD date written by
 *   app/api/push-notify/route.ts; without this its leading year would parse as a target.
 * - `profile_` (saved profile), `weigh_in_` and `check_in_` (weekly check-in) hold
 *   numbers such as a birth year or a goal weight.
 */
export const NON_MACRO_PREFERENCE_KEY_PREFIXES = [
  "notification_last_sent_",
  "profile_",
  "weigh_in_",
  "check_in_",
  // Coach walkthrough flags (Phase 3.9).
  "tour_",
] as const;

export function isNonMacroPreferenceKey(key: string): boolean {
  return (
    NON_MACRO_PREFERENCE_KEYS.has(key) ||
    NON_MACRO_PREFERENCE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

export type MacroTargetRow = {
  key: string;
  /** Raw value from DB, e.g. "2200 kcal" */
  displayValue: string;
  /** Numeric target for progress (first number in displayValue). */
  targetNumber: number;
};

/**
 * First numeric token in a preference value (handles "2200 kcal", "165", "12.5 g").
 */
export function parseLeadingNumber(value: string): number | null {
  const m = value.trim().match(/^([\d.]+)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function extractMacroTargets(
  rows: { key: string; value: string }[]
): MacroTargetRow[] {
  const out: MacroTargetRow[] = [];
  for (const row of rows) {
    const k = row.key.trim();
    if (!k || isNonMacroPreferenceKey(k)) continue;
    const n = parseLeadingNumber(row.value);
    if (n === null) continue;
    out.push({
      key: k,
      displayValue: row.value.trim(),
      targetNumber: n,
    });
  }
  return out;
}

export function formatMacroLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
