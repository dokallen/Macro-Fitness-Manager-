import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "@/lib/test-utils/fake-supabase";

let fake: FakeSupabase;
const claude = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: () => fake.client }));
vi.mock("@/lib/coach-chat", () => ({ callCoachClaudeWithTools: (...a: unknown[]) => claude(...a) }));
// Background work: collected so a test can wait for it.
const background: Promise<unknown>[] = [];
vi.mock("@/lib/supabase/user-token-client", () => ({ userTokenClient: async () => (fake.user ? fake.client : null) }));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => void background.push(p) }));
const settle = async () => {
  await Promise.all(background.splice(0));
};

import { DELETE, GET as READ_STATUS, POST as PARSE } from "@/app/api/workout-program/parse/route";
import { expandProgramReply } from "@/lib/workouts/program-prompt";
import { programDraftSchema } from "@/lib/workouts/program-schema";

const CLEAR_READ = (id?: string) => DELETE(new Request(`http://x/api/workout-program/parse${id ? `?id=${id}` : ""}`, { method: "DELETE" }));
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
  background.length = 0;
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

describe("POST /api/workout-program/parse (background read, Phase 4.2)", () => {
  const status = async () => (await READ_STATUS()).json();

  it("replies at once, reads in the background, and keeps the result until reviewed", async () => {
    let answer: (v: unknown) => void = () => {};
    claude.mockReturnValue(new Promise((r) => (answer = r)));
    const res = await PARSE(req("http://x/api/workout-program/parse", { mode: "upload", text: "Mon: bench 3x8-12 ..." }));
    expect(res.status).toBe(202);
    const { readId } = await res.json();
    expect(fake.tables.workout_program_reads).toEqual([expect.objectContaining({ id: readId, user_id: "user-1", status: "reading" })]);
    expect((await status()).status).toBe("reading");
    answer({ text: "```json\n" + JSON.stringify(draft) + "\n```", toolUses: [] });
    await settle();
    const done = await status();
    expect(done.status).toBe("ready");
    expect(done.draft.name).toBe("Upper/Lower");
    expect(fake.tables.workout_program_reads[0]!.duration_ms).toEqual(expect.any(Number));
    expect(fake.tables.workout_programs ?? []).toHaveLength(0);
    const args = claude.mock.calls[0][0] as { tools: unknown[]; system: string };
    expect(args.tools).toEqual([]);
    expect(args.system).toContain("minified JSON");
  });

  it("fills out the compact reply: plan unit, fixed reps, per-set counts, defaults", async () => {
    const compact = {
      name: "Cut",
      suggestedWeeks: 10,
      weightUnit: "lbs",
      days: [
        { name: "Chest", exercises: [{ name: "Dumbbell Bench Press", setTargets: [{ reps: 8 }, { reps: 8 }, { reps: 6 }] }, { name: "Cable Crossover", sets: 4, repMin: 8 }] },
        { name: "Rest", isRest: true },
      ],
    };
    claude.mockResolvedValue({ text: JSON.stringify(compact), toolUses: [] });
    await PARSE(req("http://x/p", { mode: "upload", text: "x" }));
    await settle();
    const { draft: d } = await status();
    expect(d.days[0].exercises[0]).toMatchObject({ sets: 3, repMin: 6, repMax: 8, weightUnit: "lbs", notes: "", restSeconds: null, supersetGroup: null });
    expect(d.days[0].exercises[0].setTargets).toEqual([{ reps: 8, weight: null }, { reps: 8, weight: null }, { reps: 6, weight: null }]);
    expect(d.days[0].exercises[1]).toMatchObject({ sets: 4, repMin: 8, repMax: 8, setTargets: null });
    expect(d.days[1]).toMatchObject({ isRest: true, exercises: [], focus: "" });
  });

  it("a new read replaces the old one", async () => {
    claude.mockResolvedValue({ text: JSON.stringify(draft), toolUses: [] });
    await PARSE(req("http://x/p", { mode: "upload", text: "x" }));
    await PARSE(req("http://x/p", { mode: "coach", text: "y" }));
    await settle();
    expect(fake.tables.workout_program_reads).toHaveLength(1);
    expect(fake.tables.workout_program_reads[0]).toMatchObject({ mode: "coach" });
  });

  it("sends an uploaded PDF as a document and a photo as an image", async () => {
    claude.mockResolvedValue({ text: JSON.stringify(draft), toolUses: [] });
    await PARSE(req("http://x/api/workout-program/parse", { mode: "upload", file: "data:application/pdf;base64,QUJD" }));
    await PARSE(req("http://x/api/workout-program/parse", { mode: "upload", file: "data:image/png;base64,QUJD" }));
    await settle();
    const types = claude.mock.calls.map((c) => (c[0] as { messages: { content: { type: string }[] }[] }).messages[0].content[0].type);
    expect(types).toEqual(["document", "image"]);
  });

  it("an unusable reply or a failed call ends as failed with a plain message; 400 for an unsupported file", async () => {
    claude.mockResolvedValue({ text: "Sorry, I can't read that.", toolUses: [] });
    await PARSE(req("http://x/p", { mode: "upload", text: "x" }));
    await settle();
    expect(await status()).toMatchObject({ status: "failed", error: expect.stringContaining("Couldn't read that plan") });
    claude.mockRejectedValue(new Error("down"));
    await PARSE(req("http://x/p", { mode: "upload", text: "x" }));
    await settle();
    expect(await status()).toMatchObject({ status: "failed", error: expect.stringContaining("Try again") });
    expect((await PARSE(req("http://x/p", { mode: "upload", file: "data:text/html;base64,QUJD" }))).status).toBe(400);
  });

  it("a read stuck past the time limit is reported as failed", async () => {
    fake = createFakeSupabase({
      user_preferences: [],
      workout_program_reads: [{ id: "r1", user_id: "user-1", mode: "upload", status: "reading", created_at: "2026-11-30T10:00:00Z" }],
    });
    expect(await status()).toMatchObject({ status: "failed", error: expect.stringContaining("too long") });
    expect(fake.tables.workout_program_reads[0]).toMatchObject({ status: "failed" });
  });

  it("clearing one read by id never removes a newer one", async () => {
    claude.mockResolvedValue({ text: JSON.stringify(draft), toolUses: [] });
    const first = (await (await PARSE(req("http://x/p", { mode: "upload", text: "x" }))).json()).readId;
    await PARSE(req("http://x/p", { mode: "upload", text: "y" }));
    await settle();
    await CLEAR_READ(first);
    expect((await status()).status).toBe("ready");
  });

  it("start over and saving the program clear the read", async () => {
    claude.mockResolvedValue({ text: JSON.stringify(draft), toolUses: [] });
    await PARSE(req("http://x/p", { mode: "upload", text: "x" }));
    await settle();
    expect((await CLEAR_READ()).status).toBe(200);
    expect((await status()).status).toBe("none");
    await PARSE(req("http://x/p", { mode: "upload", text: "x" }));
    await settle();
    await save({});
    expect((await status()).status).toBe("none");
  });

  it("requires sign-in", async () => {
    fake = createFakeSupabase({}, null);
    expect((await PARSE(req("http://x/p", { mode: "coach", text: "x" }))).status).toBe(401);
    expect((await READ_STATUS()).status).toBe(401);
    expect((await CLEAR_READ()).status).toBe(401);
    expect((await save({})).status).toBe(401);
  });
});

describe("expandProgramReply edge cases", () => {
  const parse = (x: unknown) => programDraftSchema.safeParse(expandProgramReply(x));
  const plan = (exercise: Record<string, unknown>) => ({ name: "P", suggestedWeeks: 8, days: [{ name: "D", exercises: [exercise] }] });

  it("keeps a full-format reply as it was", () => {
    const r = parse(draft);
    expect(r.success && r.data.days[0]!.exercises[0]).toMatchObject({ sets: 3, repMin: 8, repMax: 12, weightUnit: "lbs" });
  });
  it("repMax alone means a fixed count", () => {
    const r = parse(plan({ name: "Curl", sets: 3, repMax: 10 }));
    expect(r.success && r.data.days[0]!.exercises[0]).toMatchObject({ repMin: 10, repMax: 10 });
  });
  it("per-set targets win over a conflicting range", () => {
    const r = parse(plan({ name: "Squat", sets: 5, repMin: 12, setTargets: [{ reps: 10 }, { reps: 8 }, { reps: 6 }] }));
    expect(r.success && r.data.days[0]!.exercises[0]).toMatchObject({ sets: 3, repMin: 6, repMax: 10 });
  });
  it("rejects a set without reps, a normal exercise without sets, and non-objects", () => {
    expect(parse(plan({ name: "Row", setTargets: [{ reps: 8 }, { weight: 100 }] })).success).toBe(false);
    expect(parse(plan({ name: "Row", repMin: 8 })).success).toBe(false);
    expect(parse("nope").success).toBe(false);
    expect(parse(null).success).toBe(false);
  });
});

describe("per-set targets (Phase 3.11)", () => {
  it("saves a cardio day without exercises, and drops exercises from it", async () => {
    const withCardio = {
      ...draft,
      days: [
        draft.days[0],
        {
          name: "Abs & Cardio",
          focus: "",
          isRest: false,
          exercises: [ex("Made Up Crunch")],
          cardio: { parts: [{ name: "Cardio", options: [{ label: "45 min HIIT", minutes: 45 }] }] },
        },
      ],
    };
    const res = await SAVE(req("http://x/api/workout-program", { draft: withCardio, source: "upload", lengthWeeks: 10, startDate: "2026-11-30" }));
    expect(res.status).toBe(200);
    expect(fake.tables.workout_program_days[1]).toMatchObject({ cardio: { parts: [{ name: "Cardio" }] } });
    expect(fake.tables.workout_program_exercises.map((e) => e.name)).not.toContain("Made Up Crunch");
  });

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

  it("saves weekly versions; extra or bad ones are dropped, not the plan", async () => {
    const withAlt = {
      ...draft,
      days: [
        {
          name: "Chest",
          focus: "",
          isRest: false,
          exercises: [
            { ...ex("Dumbbell Bench Press"), alternates: ["Barbell Bench Press"] },
            { ...ex("Incline Press"), alternates: ["A", "B", "", 7, "C", "D", "E"] },
          ],
        },
      ],
    };
    const res = await SAVE(req("http://x/api/workout-program", { draft: withAlt, source: "upload", lengthWeeks: 8, startDate: "2026-11-30" }));
    expect(res.status).toBe(200);
    expect(fake.tables.workout_program_exercises.map((e) => e.alternates)).toEqual([["Barbell Bench Press"], ["A", "B", "C", "D"]]);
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
