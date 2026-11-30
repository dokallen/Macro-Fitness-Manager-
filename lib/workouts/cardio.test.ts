import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  cardioSummary,
  channelMatches,
  dayTitle,
  mergeCardioVideos,
  parseCardioPlan,
  readVideoChannels,
  videoIdFromNote,
  videoNote,
  VIDEO_CHANNELS_KEY,
  writeVideoChannels,
} from "@/lib/workouts/cardio";
import { isoMinutes } from "@/lib/workouts/video-search";
import { programDaySchema } from "@/lib/workouts/program-schema";

const plan = {
  parts: [
    { name: "Core", options: [{ label: "20 min core", minutes: 20 }] },
    { name: "Cardio", options: [{ label: "1 hr low intensity", minutes: 60 }, { label: "45 min HIIT", minutes: 45 }] },
  ],
};

describe("cardio plans", () => {
  it("reads a plan and sums it up", () => {
    expect(cardioSummary(parseCardioPlan(plan)!)).toBe("Core · 20 min core; Cardio · 1 hr low intensity or 45 min HIIT");
    expect(parseCardioPlan({ parts: [] })).toBeNull();
    expect(parseCardioPlan("nope")).toBeNull();
  });
  it("a day keeps a usable cardio plan and drops a broken one", () => {
    expect(programDaySchema.parse({ name: "Abs & Cardio", cardio: plan }).cardio?.parts).toHaveLength(2);
    expect(programDaySchema.parse({ name: "Abs & Cardio", cardio: { parts: [{ name: "x", options: [] }] } }).cardio).toBeNull();
    expect(programDaySchema.parse({ name: "Legs" }).cardio).toBeNull();
  });
});

describe("day titles", () => {
  it("a weekday heading gives way to what the day trains", () => {
    expect(dayTitle("Monday", "Chest & Triceps")).toBe("Chest & Triceps");
    expect(dayTitle("Wed", "Back")).toBe("Back");
    expect(dayTitle("Chest & Triceps", "")).toBe("Chest & Triceps");
    expect(dayTitle("Monday", "")).toBe("Monday");
  });
});

describe("favorite channels", () => {
  it("reads a JSON list or a comma list, without repeats", () => {
    expect(readVideoChannels([{ key: VIDEO_CHANNELS_KEY, value: '["Juice & Toya"," bullyjuice ","BullyJuice"]' }])).toEqual(["Juice & Toya", "bullyjuice"]);
    expect(readVideoChannels([{ key: VIDEO_CHANNELS_KEY, value: "A, B" }])).toEqual(["A", "B"]);
    expect(readVideoChannels([])).toEqual([]);
    expect(JSON.parse(writeVideoChannels(["A", "a", ""]))).toEqual(["A"]);
  });
  it("matches channel names loosely", () => {
    expect(channelMatches("Juice & Toya", "juice and toya")).toBe(false);
    expect(channelMatches("Juice & Toya", "Juice&Toya")).toBe(true);
    expect(channelMatches("BullyJuice", "Bully Juice")).toBe(true);
  });
});

describe("YouTube list", () => {
  const v = (id: string, channel: string) => ({ videoId: id.padEnd(11, "x"), title: id, channel, minutes: 45 });
  it("favorites first (only their own videos), no repeats, last time on top", () => {
    const out = mergeCardioVideos(
      [{ channel: "BullyJuice", videos: [v("a", "BullyJuice"), v("b", "Someone Else")] }],
      [v("c", "Other"), v("a", "BullyJuice")],
      "c".padEnd(11, "x")
    );
    expect(out.map((x) => x.title)).toEqual(["c", "a"]);
  });
  it("keeps the video in a log's notes", () => {
    expect(videoIdFromNote(videoNote("abcdefghijk", "BullyJuice"))).toBe("abcdefghijk");
    expect(videoIdFromNote("felt good")).toBeNull();
  });
  it("reads video lengths", () => {
    expect(isoMinutes("PT45M12S")).toBe(45);
    expect(isoMinutes("PT1H2M")).toBe(62);
    expect(isoMinutes("P1D")).toBeNull();
  });
});
