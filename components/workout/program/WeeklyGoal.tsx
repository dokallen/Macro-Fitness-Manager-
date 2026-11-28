"use client";

import { useState } from "react";
import { toast } from "sonner";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { WORKOUT_GOAL_KEY } from "@/lib/workouts/streak";

/**
 * The user's weekly workout goal (days per week, Phase 3). No default: until
 * it's set, there is no streak. Saves as soon as it changes.
 */
export function WeeklyGoalPicker({
  userId,
  goal,
  onChange,
}: {
  userId: string;
  goal: number | null;
  onChange: (goal: number | null) => void;
}) {
  const [saving, setSaving] = useState(false);

  async function save(value: string) {
    const supabase = createBrowserSupabaseClient();
    setSaving(true);
    try {
      const { error } = value
        ? await supabase.from("user_preferences").upsert(
            { user_id: userId, key: WORKOUT_GOAL_KEY, value, updated_by: "user", updated_at: new Date().toISOString() },
            { onConflict: "user_id,key" }
          )
        : await supabase.from("user_preferences").delete().eq("user_id", userId).eq("key", WORKOUT_GOAL_KEY);
      if (error) {
        toast.error(error.message);
        return;
      }
      if (value) {
        // Home counts weeks on the server, which needs the user's zone. Only fill it if missing.
        const { data: tzRow } = await supabase
          .from("user_preferences")
          .select("value")
          .eq("user_id", userId)
          .eq("key", "notification_timezone")
          .maybeSingle();
        if (!tzRow?.value?.trim()) {
          await supabase.from("user_preferences").upsert(
            {
              user_id: userId,
              key: "notification_timezone",
              value: Intl.DateTimeFormat().resolvedOptions().timeZone,
              updated_by: "user",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id,key" }
          );
        }
      }
      onChange(value ? Number(value) : null);
      toast.success(value ? `Goal: ${value} day${value === "1" ? "" : "s"} a week.` : "Weekly goal cleared.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="flex items-center gap-2 text-sm text-foreground">
      Workout days per week
      <select
        aria-label="Workout days per week"
        className="h-9 rounded-md border border-border bg-transparent px-2 text-sm text-foreground"
        value={goal ?? ""}
        disabled={saving}
        onChange={(e) => void save(e.target.value)}
      >
        <option value="">Not set</option>
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}
