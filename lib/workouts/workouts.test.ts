import { describe, expect, it } from "vitest";

import { isNonMacroPreferenceKey } from "@/lib/dashboard/preferences";
import { suggestNext, type ExerciseTarget } from "@/lib/workouts/progression";
import { buildRecords, recordFor } from "@/lib/workouts/records";
import { WORKOUT_GOAL_KEY, readWeeklyGoal, weekStartOf, weeklyStreak } from "@/lib/workouts/streak";
import { embedUrl, normalizeExerciseName, parseYouTubeId } from "@/lib/workouts/youtube";

describe("weekly-goal streak", () => {
  // 2026-11-23 is a Monday.
  it("weeks run Monday to Sunday", () => {
    expect(weekStartOf("2026-11-23")).toBe("2026-11-23");
    expect(weekStartOf("2026-11-29")).toBe("2026-11-23");
    expect(weekStartOf("2026-11-30")).toBe("2026-11-30");
  });

  it("counts this week's days, and this week once the goal is reached", () => {
    const days = ["2026-11-23", "2026-11-25", "2026-11-25", "2026-11-27"];
    expect(weeklyStreak(days, 4, "2026-11-28")).toEqual({ goal: 4, thisWeek: 3, thisWeekDone: false, streakWeeks: 0 });
    expect(weeklyStreak([...days, "2026-11-28"], 4, "2026-11-28")).toMatchObject({ thisWeek: 4, thisWeekDone: true, streakWeeks: 1 });
  });

  it("an unfinished week never breaks the streak; a missed finished week does", () => {
    const lastTwoWeeks = ["2026-11-09", "2026-11-11", "2026-11-13", "2026-11-16", "2026-11-18", "2026-11-20"];
    // Goal 3 met in the weeks of 11-09 and 11-16; this week (11-23) has 0 so far.
    expect(weeklyStreak(lastTwoWeeks, 3, "2026-11-24").streakWeeks).toBe(2);
    // Week of 11-02 missed (1 day) stops the walk back.
    expect(weeklyStreak(["2026-11-03", ...lastTwoWeeks], 3, "2026-11-24").streakWeeks).toBe(2);
    // Last week missed: streak 0 even though older weeks were fine.
    expect(weeklyStreak(lastTwoWeeks.slice(0, 3), 3, "2026-11-24").streakWeeks).toBe(0);
  });

  it("ignores future dates; the goal is a user setting with no default, never a macro target", () => {
    expect(weeklyStreak(["2026-11-30"], 1, "2026-11-28").thisWeek).toBe(0);
    expect(readWeeklyGoal([])).toBeNull();
    expect(readWeeklyGoal([{ key: WORKOUT_GOAL_KEY, value: "4" }])).toBe(4);
    expect(readWeeklyGoal([{ key: WORKOUT_GOAL_KEY, value: "9" }])).toBeNull();
    expect(isNonMacroPreferenceKey(WORKOUT_GOAL_KEY)).toBe(true);
  });
});

describe("progression (double progression)", () => {
  const bench: ExerciseTarget = { targetSets: 3, repMin: 8, repMax: 12, increment: 5, startWeight: null, weightUnit: "lbs" };

  it("first session: start weight or find one, at the bottom of the range", () => {
    expect(suggestNext(bench, [])).toMatchObject({ increased: false, sets: [{ setNumber: 1, targetReps: 8, weight: null }, { setNumber: 2 }, { setNumber: 3 }] });
    expect(suggestNext(bench, []).note).toMatch(/pick a weight/);
    expect(suggestNext({ ...bench, startWeight: 135 }, []).sets[0]!.weight).toBe(135);
  });

  it("all sets at the top of the range: add the increment, back to the bottom", () => {
    const last = [1, 2, 3].map((n) => ({ setNumber: n, reps: 12, weight: 135 }));
    const s = suggestNext(bench, last);
    expect(s).toMatchObject({ increased: true });
    expect(s.sets.every((x) => x.weight === 140 && x.targetReps === 8)).toBe(true);
    expect(s.note).toMatch(/add 5 lbs/);
  });

  it("otherwise: same weight, one more rep per set, capped at the top", () => {
    const last = [
      { setNumber: 1, reps: 12, weight: 135 },
      { setNumber: 2, reps: 10, weight: 135 },
      { setNumber: 3, reps: 9, weight: 135 },
    ];
    const s = suggestNext(bench, last);
    expect(s.increased).toBe(false);
    expect(s.sets.map((x) => [x.weight, x.targetReps])).toEqual([[135, 12], [135, 11], [135, 10]]);
  });

  it("bodyweight (no increment): builds reps only", () => {
    const pullups: ExerciseTarget = { ...bench, increment: null };
    const last = [1, 2, 3].map((n) => ({ setNumber: n, reps: 12, weight: null }));
    expect(suggestNext(pullups, last)).toMatchObject({ increased: false });
    expect(suggestNext(pullups, last).note).toMatch(/harder variation/);
  });

  it("uses the heaviest weight from last time as the working weight", () => {
    const last = [
      { setNumber: 1, reps: 12, weight: 95 }, // warm-up
      { setNumber: 2, reps: 12, weight: 135 },
      { setNumber: 3, reps: 12, weight: 135 },
      { setNumber: 4, reps: 12, weight: 135 },
    ];
    expect(suggestNext(bench, last).sets[0]!.weight).toBe(140);
  });
});

describe("personal records", () => {
  const history = [
    { reps: 10, weight: 135 },
    { reps: 8, weight: 145 },
    { reps: 12, weight: null },
  ];
  const r = buildRecords(history);

  it("heavier than ever is a weight record", () => expect(recordFor({ reps: 3, weight: 150 }, r)).toBe("weight"));
  it("more reps at a weight is a rep record", () => {
    expect(recordFor({ reps: 11, weight: 135 }, r)).toBe("reps");
    expect(recordFor({ reps: 13, weight: null }, r)).toBe("reps");
  });
  it("matching or below is not a record; the first set ever is not either", () => {
    expect(recordFor({ reps: 10, weight: 135 }, r)).toBeNull();
    expect(recordFor({ reps: 20, weight: 100 }, r)).toBeNull();
    expect(recordFor({ reps: 5, weight: 100 }, buildRecords([]))).toBeNull();
  });
});

describe("YouTube links", () => {
  it("reads every common link shape", () => {
    for (const u of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "dQw4w9WgXcQ",
    ]) {
      expect(parseYouTubeId(u), u).toBe("dQw4w9WgXcQ");
    }
  });
  it("rejects anything else", () => {
    for (const u of ["https://evil.example/watch?v=dQw4w9WgXcQ", "not a link", "https://youtube.com/watch?v=short", ""]) {
      expect(parseYouTubeId(u), u).toBeNull();
    }
  });
  it("embeds without tracking cookies; names normalize", () => {
    expect(embedUrl("dQw4w9WgXcQ")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1");
    expect(normalizeExerciseName("  DB Bench-Press! ")).toBe("db bench press");
  });
});

import { allSets, lastTimeSets, nextTrainingPosition } from "@/lib/workouts/today";

describe("today's day and last time", () => {
  it("goes to the next training day, skipping rest days, wrapping around", () => {
    // Days 1,2,4,5 train; 3 and 6 are rest.
    const t = [1, 2, 4, 5];
    expect(nextTrainingPosition(t, null)).toBe(1);
    expect(nextTrainingPosition(t, 2)).toBe(4);
    expect(nextTrainingPosition(t, 5)).toBe(1);
    expect(nextTrainingPosition(t, 99)).toBe(1);
    expect(nextTrainingPosition([], 1)).toBeNull();
  });

  const h = [
    { sessionId: "old", loggedAt: "2026-11-10T12:00:00Z", exerciseName: "Barbell Squat", setNumber: null, sets: 3, reps: 8, weight: 185 },
    { sessionId: "s1", loggedAt: "2026-11-20T12:00:00Z", exerciseName: "barbell squat", setNumber: 2, sets: 1, reps: 9, weight: 195 },
    { sessionId: "s1", loggedAt: "2026-11-20T12:00:00Z", exerciseName: "Barbell Squat", setNumber: 1, sets: 1, reps: 10, weight: 195 },
    { sessionId: "today", loggedAt: "2026-11-28T12:00:00Z", exerciseName: "Barbell Squat", setNumber: 1, sets: 1, reps: 12, weight: 200 },
  ];

  it("last time = the latest earlier session, in set order, matched by name", () => {
    expect(lastTimeSets(h, "BARBELL SQUAT", "today")).toEqual([
      { setNumber: 1, reps: 10, weight: 195 },
      { setNumber: 2, reps: 9, weight: 195 },
    ]);
  });

  it("older aggregated rows expand to one row per set", () => {
    expect(lastTimeSets(h.slice(0, 1), "Barbell Squat")).toEqual([1, 2, 3].map((n) => ({ setNumber: n, reps: 8, weight: 185 })));
    expect(lastTimeSets(h, "Deadlift")).toEqual([]);
  });

  it("records use every earlier set except today's", () => {
    expect(allSets(h, "Barbell Squat", "today")).toHaveLength(3);
  });
});

import { streakLine } from "@/lib/workouts/streak";

describe("streak line", () => {
  it("shows this week against the goal and the streak", () => {
    expect(streakLine({ goal: 4, thisWeek: 2, thisWeekDone: false, streakWeeks: 0 })).toBe("This week 2/4");
    expect(streakLine({ goal: 4, thisWeek: 4, thisWeekDone: true, streakWeeks: 1 })).toBe("This week 4/4 ✓ · 1-week streak");
    expect(streakLine({ goal: 3, thisWeek: 1, thisWeekDone: false, streakWeeks: 5 })).toBe("This week 1/3 · 5-week streak 🔥");
  });
});
