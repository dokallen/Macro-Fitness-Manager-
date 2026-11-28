"use client";

import { useEffect, useState } from "react";

import { WeeklyGoalPicker } from "@/components/workout/program/WeeklyGoal";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { readWeeklyGoal, WORKOUT_GOAL_KEY } from "@/lib/workouts/streak";

/** Settings: the weekly workout goal that drives the streak (Phase 3). */
export function WorkoutGoalSection({ userId }: { userId: string }) {
  const [goal, setGoal] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { data, error: err } = await createBrowserSupabaseClient()
        .from("user_preferences")
        .select("key, value")
        .eq("user_id", userId)
        .eq("key", WORKOUT_GOAL_KEY);
      if (err) {
        setError(err.message);
        return;
      }
      setGoal(readWeeklyGoal(data ?? []));
      setLoaded(true);
    })();
  }, [userId]);

  return (
    <div className="supp-card" style={{ marginTop: 20 }}>
      <h2
        style={{
          fontFamily: "var(--fd)",
          fontSize: 13,
          letterSpacing: 2,
          color: "var(--accent3)",
          textTransform: "uppercase",
          marginBottom: 12,
        }}
      >
        🔥 WORKOUT STREAK
      </h2>
      {error ? <p style={{ fontSize: 14, color: "var(--text2)" }}>Could not load your goal: {error}</p> : null}
      {loaded ? <WeeklyGoalPicker userId={userId} goal={goal} onChange={setGoal} /> : null}
      <p style={{ fontSize: 12, color: "var(--text2)", marginTop: 8 }}>
        A week (Mon–Sun) counts once you work out this many days. Rest days never break your streak.
      </p>
    </div>
  );
}
