import { describe, expect, it } from "vitest";

import { dayExercises, extraId, planAnchor, weekChoice, type PlanExercise } from "@/lib/workouts/day-view";
import { buildBlocks, type ExtraExercise } from "@/lib/workouts/superset";

const plan = (id: string, position: number, superset_group: number | null = null, day_id = "d1"): PlanExercise => ({
  id,
  day_id,
  position,
  name: id.toUpperCase(),
  target_sets: 3,
  rep_min: 8,
  rep_max: 12,
  rest_seconds: 90,
  increment: 5,
  start_weight: null,
  weight_unit: "lbs",
  notes: "",
  set_targets: null,
  superset_group,
  alternates: [],
});
const extra = (key: string, anchor: string): ExtraExercise => ({ key, name: key, sets: 3, reps: 10, weight: null, unit: "lbs", anchor });

describe("dayExercises", () => {
  it("orders the plan, keeps its supersets, skips other days", () => {
    const out = dayExercises([plan("b", 2, 1), plan("a", 1), plan("c", 3, 1), plan("z", 1, null, "d2")], "d1", []);
    expect(out.map((e) => [e.id, e.group])).toEqual([
      ["a", null],
      ["b", "g1"],
      ["c", "g1"],
    ]);
  });

  it("an exercise added under a loose one forms a superset with it", () => {
    const out = dayExercises([plan("a", 1), plan("b", 2)], "d1", [extra("lunge", "a")]);
    const blocks = buildBlocks(out).map((b) => b.map((e) => e.id));
    expect(blocks).toEqual([["a", extraId("lunge")], ["b"]]);
    expect(out.find((e) => e.id === extraId("lunge"))).toMatchObject({ extra: true, repMin: 10, repMax: 10, targetSets: 3 });
  });

  it("joins an existing superset, including one made of added exercises", () => {
    const out = dayExercises([plan("a", 1, 1), plan("b", 2, 1)], "d1", [extra("c", "b"), extra("d", extraId("c"))]);
    expect(new Set(out.map((e) => e.group))).toEqual(new Set(["g1"]));
  });

  it("an added exercise whose anchor is gone stands alone", () => {
    const out = dayExercises([plan("a", 1)], "d1", [extra("c", "missing")]);
    expect(out.map((e) => e.group)).toEqual([null, null]);
  });
});

describe("weekChoice", () => {
  const opts = ["Dumbbell Bench Press", "Barbell Bench Press"];
  it("a locked week wins, then what's picked, then the next after last week, then the first", () => {
    expect(weekChoice(opts, "Barbell Bench Press", "Dumbbell Bench Press", undefined)).toBe("Barbell Bench Press");
    expect(weekChoice(opts, undefined, "Barbell Bench Press", "Barbell Bench Press")).toBe("Barbell Bench Press");
    expect(weekChoice(opts, undefined, undefined, "Dumbbell Bench Press")).toBe("Barbell Bench Press");
    expect(weekChoice(opts, undefined, undefined, "Barbell Bench Press")).toBe("Dumbbell Bench Press");
    expect(weekChoice(opts, undefined, undefined, undefined)).toBe("Dumbbell Bench Press");
    expect(weekChoice(opts, undefined, "Not an option", "Gone")).toBe("Dumbbell Bench Press");
  });
  it("exercises list their options, plan name first", () => {
    const out = dayExercises([{ ...plan("a", 1), alternates: ["Barbell A"] }], "d1", []);
    expect(out[0]!.options).toEqual(["A", "Barbell A"]);
  });
});

describe("planAnchor", () => {
  it("follows added exercises back to the plan exercise", () => {
    const xs = [extra("c", "a"), extra("d", extraId("c"))];
    expect(planAnchor(extraId("d"), xs)).toBe("a");
    expect(planAnchor("a", xs)).toBe("a");
    expect(planAnchor(extraId("nope"), xs)).toBeNull();
  });
});
