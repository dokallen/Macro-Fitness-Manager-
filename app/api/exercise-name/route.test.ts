import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "@/lib/test-utils/fake-supabase";

let fake: FakeSupabase;
const chat = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: () => fake.client }));
vi.mock("@/lib/coach-chat", () => ({ callCoachClaudeChat: (...a: unknown[]) => chat(...a) }));

import { POST } from "@/app/api/exercise-name/route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/exercise-name", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
  fake = createFakeSupabase({});
  chat.mockReset();
});

describe("/api/exercise-name", () => {
  it("returns the standard name", async () => {
    chat.mockResolvedValue('"Dumbbell Romanian Deadlift"');
    const res = await post({ name: "db rdl" });
    expect(await res.json()).toEqual({ name: "Dumbbell Romanian Deadlift", standardized: true });
  });

  it("falls back to what was typed when the lookup fails", async () => {
    chat.mockRejectedValue(new Error("down"));
    expect(await (await post({ name: "zercher squat" })).json()).toEqual({ name: "zercher squat", standardized: false });
  });

  it("refuses an empty name without calling the Coach", async () => {
    expect((await post({ name: "  " })).status).toBe(400);
    expect(chat).not.toHaveBeenCalled();
  });
});
