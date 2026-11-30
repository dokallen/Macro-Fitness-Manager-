import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "@/lib/test-utils/fake-supabase";

let fake: FakeSupabase;
const claude = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: () => fake.client }));
vi.mock("@/lib/coach-chat", () => ({ callCoachClaudeWithTools: (...a: unknown[]) => claude(...a) }));

import { POST as PARSE } from "@/app/api/workout-program/parse/route";
import { POST as SAVE } from "@/app/api/workout-program/route";

const ex = (name: string) => ({
  name,
  sets: 3,
  repMin: 8,
  repMax: 12,
  restSeconds: 90,
  increment: 5,
  startWeight: null,
  weightUnit: "lbs",
  notes: "",
});
const draft = {
  name: "Upper/Lower",
  description: "",
  suggestedWeeks: 8,
  progressionNote: "Add weight when every set hits the top of the range.",
  days: [
    { name: "Upper", focus: "", isRest: false, exercises: [ex("Barbell Bench Press"), ex("Barbell Row")] },
    { name: "Rest", focus: "", isRest: true, exercises: [] },
    { name: "Lower", focus: "", isRest: false, exercises: [ex("Barbell Back Squat")] },
  ],
};
const req = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const save = (body: Record<string, unknown>) =>
  SAVE(req("http://x/api/workout-program", { draft, source: "upload", lengthWeeks: 8, startDate: "2026-11-30", ...body }));

beforeEach(() => {
  fake = createFakeSupabase({ user_preferences: [] });
  claude.mockReset();
});

describe("POST /api/workout-program (save)", () => {
  it("saves the program, its days in order and their exercises", async () => {
    const res = await save({});
    expect(res.status).toBe(200);
    const [p] = fake.tables.workout_programs;
    expect(p).toMatchObject({ user_id: "user-1", name: "Upper/Lower", length_weeks: 8, start_date: "2026-11-30", source: "upload" });
    expect(fake.tables.workout_program_days.map((d) => [d.position, d.is_rest])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
    expect(fake.tables.workout_program_exercises.map((e) => e.name)).toEqual([
      "Barbell Bench Press",
      "Barbell Row",
      "Barbell Back Squat",
    ]);
    expect(fake.tables.workout_program_exercises[0]).toMatchObject({ target_sets: 3, rep_min: 8, rep_max: 12, increment: 5 });
  });

  it("is locked: replacing a running program needs a reason", async () => {
    fake.tables.workout_programs = [{ id: "old", user_id: "user-1", name: "Old plan", description: "", status: "active", start_date: "2026-11-23", length_weeks: 8 }];
    const res = await save({});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ needsReason: true });
    expect(fake.tables.workout_programs).toHaveLength(1);
  });

  it("with a reason, archives the old program and saves the new one", async () => {
    fake.tables.workout_programs = [{ id: "old", user_id: "user-1", name: "Old plan", description: "", status: "active", start_date: "2026-11-23", length_weeks: 8 }];
    const res = await save({ replaceReason: "Gym changed" });
    expect(res.status).toBe(200);
    const old = fake.tables.workout_programs.find((p) => p.id === "old")!;
    expect(old).toMatchObject({ status: "archived", description: "", end_reason: "Replaced early: Gym changed" });
  });

  it("a finished program needs no reason: it is marked completed", async () => {
    // Started 2026-10-05 for 8 weeks: over by 2026-11-30.
    fake.tables.workout_programs = [
      { id: "old", user_id: "user-1", name: "Old plan", description: "", status: "active", start_date: "2026-10-05", length_weeks: 8 },
    ];
    const res = await save({});
    expect(res.status).toBe(200);
    expect(fake.tables.workout_programs.find((p) => p.id === "old")).toMatchObject({ status: "completed", end_reason: "Finished" });
  });

  it("still running one day before the end", async () => {
    fake.tables.workout_programs = [
      { id: "old", user_id: "user-1", name: "Old plan", description: "", status: "active", start_date: "2026-10-06", length_weeks: 8 },
    ];
    expect((await save({})).status).toBe(409);
  });

  it("if the new program can't be saved, the old one is put back", async () => {
    fake.tables.workout_programs = [{ id: "old", user_id: "user-1", name: "Old plan", description: "", status: "active", start_date: "2026-11-23", length_weeks: 8 }];
    // First write (archive) succeeds; make the insert fail.
    const realFrom = (fake.client as { from: (t: string) => Record<string, unknown> }).from;
    let n = 0;
    (fake.client as { from: (t: string) => unknown }).from = (t: string) => {
      const b = realFrom(t);
      if (t === "workout_programs" && ++n === 3) fake.failNextWrite("workout_programs", "insert failed");
      return b;
    };
    const res = await save({ replaceReason: "Gym changed" });
    expect(res.status).toBe(500);
    expect(fake.tables.workout_programs).toEqual([expect.objectContaining({ id: "old", status: "active", end_reason: "" })]);
  });

  it("if saving exercises fails, removes the new program and restores the old one", async () => {
    fake.tables.workout_programs = [{ id: "old", user_id: "user-1", name: "Old plan", description: "keep me", status: "active", start_date: "2026-11-23", length_weeks: 8 }];
    fake.failNextWrite("workout_program_exercises", "boom");
    const res = await save({ replaceReason: "Gym changed" });
    expect(res.status).toBe(500);
    expect(fake.tables.workout_programs).toEqual([
      expect.objectContaining({ id: "old", status: "active", description: "keep me", end_reason: "" }),
    ]);
  });

  it("rejects a training day with no exercises", async () => {
    const res = await SAVE(
      req("http://x/api/workout-program", {
        draft: { ...draft, days: [...draft.days, { name: "Arms", focus: "", isRest: false, exercises: [] }] },
        source: "upload",
        lengthWeeks: 8,
        startDate: "2026-11-30",
      })
    );
    expect(res.status).toBe(400);
  });

  it("rejects a program with no training exercises", async () => {
    const res = await SAVE(
      req("http://x/api/workout-program", {
        draft: { ...draft, days: [{ name: "Rest", focus: "", isRest: true, exercises: [] }] },
        source: "upload",
        lengthWeeks: 8,
        startDate: "2026-11-30",
      })
    );
    expect(res.status).toBe(400);
  });
});

describe("POST /api/workout-program/parse", () => {
  it("returns the draft Claude read, and saves nothing", async () => {
    claude.mockResolvedValue({ text: "```json\n" + JSON.stringify(draft) + "\n```", toolUses: [] });
    const res = await PARSE(req("http://x/api/workout-program/parse", { mode: "upload", text: "Mon: bench 3x8-12 ..." }));
    expect(res.status).toBe(200);
    expect((await res.json()).draft.name).toBe("Upper/Lower");
    expect(fake.writes).toHaveLength(0);
    const args = claude.mock.calls[0][0] as { tools: unknown[]; system: string };
    expect(args.tools).toEqual([]);
  });

  it("sends an uploaded PDF as a document and a photo as an image", async () => {
    claude.mockResolvedValue({ text: JSON.stringify(draft), toolUses: [] });
    await PARSE(req("http://x/api/workout-program/parse", { mode: "upload", file: "data:application/pdf;base64,QUJD" }));
    await PARSE(req("http://x/api/workout-program/parse", { mode: "upload", file: "data:image/png;base64,QUJD" }));
    const types = claude.mock.calls.map((c) => (c[0] as { messages: { content: { type: string }[] }[] }).messages[0].content[0].type);
    expect(types).toEqual(["document", "image"]);
  });

  it("422 when the reply isn't a usable plan; 400 for an unsupported file", async () => {
    claude.mockResolvedValue({ text: "Sorry, I can't read that.", toolUses: [] });
    expect((await PARSE(req("http://x/p", { mode: "upload", text: "x" }))).status).toBe(422);
    expect((await PARSE(req("http://x/p", { mode: "upload", file: "data:text/html;base64,QUJD" }))).status).toBe(400);
  });

  it("requires sign-in", async () => {
    fake = createFakeSupabase({}, null);
    expect((await PARSE(req("http://x/p", { mode: "coach", text: "x" }))).status).toBe(401);
    expect((await save({})).status).toBe(401);
  });
});

describe("per-set targets (Phase 3.11)", () => {
  it("saves supersets; a superset of one is saved as a normal exercise", async () => {
    const withSs = {
      ...draft,
      days: [
        {
          name: "Legs",
          focus: "",
          isRest: false,
          exercises: [
            { ...ex("Front Squat"), supersetGroup: 4 },
            { ...ex("Walking Lunge"), supersetGroup: 4 },
            { ...ex("Leg Curl"), supersetGroup: 7 },
            { ...ex("Crunch"), supersetGroup: "A1" },
          ],
        },
      ],
    };
    const res = await SAVE(req("http://x/api/workout-program", { draft: withSs, source: "upload", lengthWeeks: 8, startDate: "2026-11-30" }));
    expect(res.status).toBe(200);
    expect(fake.tables.workout_program_exercises.map((e) => e.superset_group)).toEqual([1, 1, null, null]);
  });

  it("saves each set's reps and weight; set count and range follow them", async () => {
    const withSets = {
      ...draft,
      days: [
        {
          name: "Upper",
          focus: "",
          isRest: false,
          exercises: [{ ...ex("Bench Press"), setTargets: [{ reps: 10, weight: 135 }, { reps: 6, weight: 175 }] }],
        },
      ],
    };
    const res = await SAVE(
      req("http://x/api/workout-program", { draft: withSets, source: "upload", lengthWeeks: 8, startDate: "2026-11-30" })
    );
    expect(res.status).toBe(200);
    expect(fake.tables.workout_program_exercises[0]).toMatchObject({
      target_sets: 2,
      rep_min: 6,
      rep_max: 10,
      set_targets: [
        { reps: 10, weight: 135 },
        { reps: 6, weight: 175 },
      ],
    });
  });
});

describe("per-set exercise added by hand (blank origin)", () => {
  it("saves when sets/range come from its per-set rows", async () => {
    const d = {
      ...draft,
      days: [
        {
          name: "Upper",
          focus: "",
          isRest: false,
          // What the review screen sends after deriving count/range from the rows.
          exercises: [{ ...ex("Cable Row"), sets: 2, repMin: 8, repMax: 12, setTargets: [{ reps: 12, weight: null }, { reps: 8, weight: null }] }],
        },
      ],
    };
    const res = await SAVE(req("http://x/api/workout-program", { draft: d, source: "manual", lengthWeeks: 6, startDate: "2026-11-30" }));
    expect(res.status).toBe(200);
    expect(fake.tables.workout_program_exercises[0]).toMatchObject({ target_sets: 2, rep_min: 8, rep_max: 12 });
  });
});
