import { describe, expect, it } from "vitest";

import { knownExercise, suggestExercises } from "@/lib/workouts/exercise-search";
import library from "@/lib/workouts/exercise-library.json";
import {
  buildBlocks,
  linkSuperset,
  nextGroup,
  normalizeSupersets,
  parseExtras,
  roundDone,
  supersetLetter,
  supersetRows,
} from "@/lib/workouts/superset";

const ex = (name: string, supersetGroup: number | null = null) => ({ name, supersetGroup });

describe("normalizeSupersets", () => {
  it("drops one-member groups and renumbers in order", () => {
    const out = normalizeSupersets([ex("a", 5), ex("b", 5), ex("c", 2), ex("d", 9), ex("e", 9)]);
    expect(out.map((e) => e.supersetGroup)).toEqual([1, 1, null, 2, 2]);
  });
});

describe("linkSuperset", () => {
  it("pairs two loose exercises in a new group", () => {
    const out = linkSuperset([ex("a"), ex("b"), ex("c")], 2, 0);
    expect(out.map((e) => e.supersetGroup)).toEqual([1, null, 1]);
  });
  it("joins an existing superset", () => {
    const out = linkSuperset([ex("a", 1), ex("b", 1), ex("c")], 2, 1);
    expect(out.map((e) => e.supersetGroup)).toEqual([1, 1, 1]);
  });
  it("unlinking a pair leaves no superset", () => {
    const out = linkSuperset([ex("a", 1), ex("b", 1)], 1, null);
    expect(out.map((e) => e.supersetGroup)).toEqual([null, null]);
  });
  it("ignores bad indexes and self-links", () => {
    const list = [ex("a"), ex("b")];
    expect(linkSuperset(list, 0, 0)).toEqual(list);
    expect(linkSuperset(list, 5, 0)).toEqual(list);
  });
});

describe("nextGroup", () => {
  it("is one past the highest", () => {
    expect(nextGroup([null, 2, 1])).toBe(3);
    expect(nextGroup([])).toBe(1);
  });
});

describe("buildBlocks", () => {
  it("keeps superset members together at the first member", () => {
    const items = [
      { id: "1", group: null },
      { id: "2", group: "g1" },
      { id: "3", group: null },
      { id: "4", group: "g1" },
      { id: "5", group: "lonely" },
    ];
    expect(buildBlocks(items).map((b) => b.map((x) => x.id))).toEqual([["1"], ["2", "4"], ["3"], ["5"]]);
  });
});

describe("supersetRows / roundDone", () => {
  it("goes round by round and drops members with fewer sets", () => {
    expect(supersetRows([2, 3]).map((r) => `${supersetLetter(r.member)}${r.setNumber}`)).toEqual(["A1", "B1", "A2", "B2", "B3"]);
  });
  it("a round is done when every member that has it is logged", () => {
    expect(roundDone([2, 3], [[1], [1]], 1)).toBe(true);
    expect(roundDone([2, 3], [[1, 2], [1]], 2)).toBe(false);
    expect(roundDone([2, 3], [[1, 2], [1, 2, 3]], 3)).toBe(true);
  });
});

describe("parseExtras", () => {
  it("keeps valid entries and skips bad ones", () => {
    const good = { key: "k", name: " Lunges ", sets: 3, reps: 10, weight: null, unit: "lbs", anchor: "x" };
    expect(parseExtras([good, { ...good, sets: 0 }, { name: "no key" }, null])).toEqual([{ ...good, name: "Lunges" }]);
    expect(parseExtras("nope")).toEqual([]);
  });
});

describe("exercise search", () => {
  const names = ["Front Squat", "Barbell Front Squat", "Lunges", "Front Squat"];
  it("suggests names with every word, starts-with first, no duplicates", () => {
    expect(suggestExercises("front sq", names)).toEqual(["Front Squat", "Barbell Front Squat"]);
    expect(suggestExercises("", names)).toEqual([]);
  });
  it("finds a known name ignoring case and punctuation", () => {
    expect(knownExercise("front-squat", names)).toBe("Front Squat");
    expect(knownExercise("zercher", names)).toBeNull();
  });
  it("the library has common lifts", () => {
    expect(library.length).toBeGreaterThan(800);
    expect(knownExercise("barbell squat", library)).toBe("Barbell Squat");
  });
});
