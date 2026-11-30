import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeSupabase } from "@/lib/test-utils/fake-supabase";

let fake: FakeSupabase;
const search = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: () => fake.client }));
vi.mock("@/lib/workouts/video-search", () => ({ searchWorkoutVideos: (...a: unknown[]) => search(...a) }));

import { GET } from "@/app/api/cardio-videos/route";

const get = (qs: string) => GET(new Request(`http://x/api/cardio-videos?${qs}`));
const vid = (id: string, channel: string) => ({ videoId: id.padEnd(11, "x"), title: `${id} workout`, channel, minutes: 45 });

beforeEach(() => {
  fake = createFakeSupabase({
    user_preferences: [{ user_id: "user-1", key: "profile_video_channels", value: '["BullyJuice"]' }],
    video_search_cache: [],
  });
  search.mockReset();
  search.mockImplementation(async (q: string) =>
    q.includes("BullyJuice") ? [vid("fav", "BullyJuice"), vid("notfav", "Random")] : [vid("gen", "Other")]
  );
});

describe("/api/cardio-videos", () => {
  it("lists the favorite's own videos first, then others, and keeps the search", async () => {
    const body = await (await get("q=45%20min%20HIIT%20Cardio&minutes=45")).json();
    expect(body.videos.map((v: { title: string }) => v.title)).toEqual(["fav workout", "gen workout"]);
    expect(body.favorites).toEqual(["BullyJuice"]);
    expect(search).toHaveBeenCalledTimes(2);
    await get("q=45%20min%20HIIT%20Cardio&minutes=45");
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("one creator: only that creator's search", async () => {
    const body = await (await get("q=HIIT&channel=BullyJuice")).json();
    expect(body.videos.map((v: { title: string }) => v.title)).toEqual(["fav workout"]);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("puts last time's video first", async () => {
    const body = await (await get(`q=HIIT&last=${"gen".padEnd(11, "x")}`)).json();
    expect(body.videos[0].title).toBe("gen workout");
  });

  it("reports a failed search, and needs sign-in and a query", async () => {
    search.mockRejectedValue(new Error("YouTube search limit reached for today."));
    expect((await get("q=HIIT")).status).toBe(502);
    expect((await get("q=")).status).toBe(400);
    fake = createFakeSupabase({}, null);
    expect((await get("q=HIIT")).status).toBe(401);
  });
});
