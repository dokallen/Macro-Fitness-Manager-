import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "@/lib/test-utils/fake-supabase";

let fake: FakeSupabase;
const search = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: () => fake.client }));
vi.mock("@/lib/workouts/video-search", () => ({ searchExerciseVideos: (...a: unknown[]) => search(...a) }));

import { GET, PUT } from "@/app/api/exercise-video/route";

const A = "aaaaaaaaaaa";
const B = "bbbbbbbbbbb";
const get = (name: string) => GET(new Request(`http://x/api/exercise-video?name=${encodeURIComponent(name)}`));
const put = (body: unknown) =>
  PUT(new Request("http://x/api/exercise-video", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
  fake = createFakeSupabase({ user_exercise_videos: [] });
  search.mockReset();
  search.mockResolvedValue([
    { videoId: A, title: "How to squat", channel: "Coach A" },
    { videoId: B, title: "Squat form", channel: "Coach B" },
  ]);
});

describe("/api/exercise-video", () => {
  it("first open: searches once and saves the top result with the rest as alternatives", async () => {
    const res = await get("Barbell Back Squat");
    expect(await res.json()).toMatchObject({ videoId: A, candidates: [{ videoId: B }] });
    expect(fake.tables.user_exercise_videos[0]).toMatchObject({ user_id: "user-1", youtube_video_id: A, source: "search" });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("same video every time: a saved video never searches again, whatever the casing", async () => {
    await get("Barbell Back Squat");
    const res = await get("barbell  back squat");
    expect((await res.json()).videoId).toBe(A);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("wrong video: pick another or paste a link; bad links are refused", async () => {
    await get("Barbell Back Squat");
    expect((await put({ action: "set", name: "Barbell Back Squat", link: B })).status).toBe(200);
    expect((await (await get("Barbell Back Squat")).json()).videoId).toBe(B);
    expect((await put({ action: "set", name: "Barbell Back Squat", link: `https://youtu.be/${A}` })).status).toBe(200);
    expect(fake.tables.user_exercise_videos[0]).toMatchObject({ youtube_video_id: A, source: "user" });
    expect((await put({ action: "set", name: "Barbell Back Squat", link: "https://evil.example/x" })).status).toBe(400);
  });

  it("search again: reset removes the saved video so the next open searches", async () => {
    await get("Barbell Back Squat");
    await put({ action: "reset", name: "Barbell Back Squat" });
    expect(fake.tables.user_exercise_videos).toHaveLength(0);
    await get("Barbell Back Squat");
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("search failure is reported, nothing saved", async () => {
    search.mockRejectedValue(new Error("Video search limit reached for today."));
    const res = await get("Deadlift");
    expect(res.status).toBe(502);
    expect(fake.tables.user_exercise_videos).toHaveLength(0);
  });
});
