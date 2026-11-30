import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "@/lib/test-utils/fake-supabase";
import { buildSuggestionRequest, buildSuggestionSystemPrompt, parseSuggestions } from "@/lib/workouts/suggestions";

let fake: FakeSupabase;
const chat = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: () => fake.client }));
vi.mock("@/lib/coach-chat", () => ({ callCoachClaudeChat: (...a: unknown[]) => chat(...a) }));

import { POST } from "@/app/api/exercise-suggestions/route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/exercise-suggestions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const picks = [
  { name: "Cable Chest Fly", reason: "Same muscle: chest finisher" },
  { name: "Seated Cable Row", reason: "Opposite muscle: back" },
];

beforeEach(() => {
  fake = createFakeSupabase({ user_preferences: [], exercise_suggestions: [] });
  chat.mockReset();
});

describe("/api/exercise-suggestions", () => {
  it("asks the Coach once per exercise and keeps the picks", async () => {
    chat.mockResolvedValue(JSON.stringify(picks));
    const first = await (await post({ purpose: "superset", anchor: "Dumbbell Bench Press", dayExercises: ["Cable Crossover"] })).json();
    expect(first.suggestions).toEqual(picks);
    const again = await (await post({ purpose: "superset", anchor: "dumbbell bench press" })).json();
    expect(again.suggestions).toEqual(picks);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(String((chat.mock.calls[0][0] as { messages: { content: string }[] }).messages[0]!.content)).toContain("Cable Crossover");
  });

  it("swap picks are kept apart from superset picks", async () => {
    chat.mockResolvedValue(JSON.stringify(picks));
    await post({ purpose: "superset", anchor: "Dumbbell Bench Press" });
    await post({ purpose: "swap", anchor: "Dumbbell Bench Press" });
    expect(chat).toHaveBeenCalledTimes(2);
  });

  it("says so when the Coach can't answer, and keeps nothing", async () => {
    chat.mockRejectedValue(new Error("down"));
    expect((await post({ purpose: "add", anchor: "Chest & Triceps" })).status).toBe(502);
    chat.mockResolvedValue("no idea");
    expect((await post({ purpose: "add", anchor: "Chest & Triceps" })).status).toBe(502);
    expect(fake.tables.exercise_suggestions).toHaveLength(0);
  });

  it("requires sign-in and a valid request", async () => {
    expect((await post({ purpose: "nope", anchor: "x" })).status).toBe(400);
    fake = createFakeSupabase({}, null);
    expect((await post({ purpose: "swap", anchor: "x" })).status).toBe(401);
    expect(chat).not.toHaveBeenCalled();
  });
});

describe("suggestion helpers", () => {
  it("reads a fenced reply, drops bad and duplicate items, caps at 6", () => {
    const list = [...picks, { name: "cable chest fly", reason: "dup" }, { name: 5 }, ...Array.from({ length: 8 }, (_, i) => ({ name: `Ex ${i}`, reason: "" }))];
    const out = parseSuggestions("```json\n" + JSON.stringify(list) + "\n```");
    expect(out).toHaveLength(6);
    expect(out[0]).toEqual(picks[0]);
    expect(parseSuggestions("nothing")).toEqual([]);
  });
  it("cardio picks: plain workouts with how-to, never creators", () => {
    expect(buildSuggestionRequest({ purpose: "cardio", anchor: "Day 2 · Cardio: 45 min HIIT", focus: "Abs & Cardio", dayExercises: [], profile: {} })).toContain("interval format");
    expect(buildSuggestionSystemPrompt("cardio")).toContain("Never name a YouTube channel");
  });
  it("asks for same and opposite muscle on supersets", () => {
    expect(buildSuggestionRequest({ purpose: "superset", anchor: "Squat", dayExercises: [], profile: {} })).toContain("opposite muscle");
  });
});
