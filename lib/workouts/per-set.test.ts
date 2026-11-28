import { describe, expect, it } from "vitest";

import { exerciseSummary, parseSetTargets } from "@/lib/workouts/exercise-summary";
import { programExerciseSchema } from "@/lib/workouts/program-schema";
import { suggestNext } from "@/lib/workouts/progression";

const plan = [
  { reps: 10, weight: 135 },
  { reps: 8, weight: 155 },
  { reps: 6, weight: 175 },
];
const t = { targetSets: 3, repMin: 6, repMax: 10, increment: 5, startWeight: null, weightUnit: "lbs", setTargets: plan };

describe("per-set plans", () => {
  it("first time: the planned sets", () => {
    const s = suggestNext(t, []);
    expect(s.sets).toEqual([
      { setNumber: 1, targetReps: 10, weight: 135 },
      { setNumber: 2, targetReps: 8, weight: 155 },
      { setNumber: 3, targetReps: 6, weight: 175 },
    ]);
  });

  it("every set hit its reps → add the increment to each set", () => {
    const last = [
      { setNumber: 1, reps: 10, weight: 135 },
      { setNumber: 2, reps: 9, weight: 155 },
      { setNumber: 3, reps: 6, weight: 175 },
    ];
    const s = suggestNext(t, last);
    expect(s.increased).toBe(true);
    expect(s.sets.map((x) => x.weight)).toEqual([140, 160, 180]);
    expect(s.note).toContain("add 5 lbs to each set");
  });

  it("a set fell short → same weights as last time", () => {
    const last = [
      { setNumber: 1, reps: 10, weight: 140 },
      { setNumber: 2, reps: 7, weight: 160 },
      { setNumber: 3, reps: 6, weight: 180 },
    ];
    const s = suggestNext(t, last);
    expect(s.increased).toBe(false);
    expect(s.sets.map((x) => x.weight)).toEqual([140, 160, 180]);
  });

  it("plans without per-set targets work as before", () => {
    expect(suggestNext({ ...t, setTargets: null }, []).sets).toHaveLength(3);
  });

  it("summary line in plain English", () => {
    expect(exerciseSummary({ sets: 3, repMin: 6, repMax: 10, restSeconds: 90, increment: 5, weightUnit: "lbs", setTargets: plan })).toBe(
      "3 sets: 10 × 135, 8 × 155, 6 × 175 lbs · rest 90s · +5 lbs when every set hits its reps"
    );
    expect(exerciseSummary({ sets: 4, repMin: 6, repMax: 8, restSeconds: 90, increment: 5, weightUnit: "lbs", setTargets: null })).toBe(
      "4 sets of 6–8 · rest 90s · +5 lbs when every set hits 8"
    );
  });

  it("reads stored targets safely", () => {
    expect(parseSetTargets([{ reps: 8, weight: null }])).toEqual([{ reps: 8, weight: null }]);
    expect(parseSetTargets(null)).toBeNull();
    expect(parseSetTargets([{ reps: "8" }])).toBeNull();
    expect(parseSetTargets([])).toBeNull();
  });

  it("drafts from the Coach default to no per-set targets", () => {
    const e = programExerciseSchema.parse({
      name: "Bench",
      sets: 3,
      repMin: 8,
      repMax: 12,
      restSeconds: null,
      increment: null,
      startWeight: null,
      weightUnit: "",
      notes: "",
    });
    expect(e.setTargets).toBeNull();
  });
});
