import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { askCoachDraft, pageLabelFor, TOURS, tourHiddenOn, tourKeyFor, tourSeenKey } from "@/lib/tour/tours";
import { isNonMacroPreferenceKey } from "@/lib/dashboard/preferences";
import { isHiddenFromCoachPrompt } from "@/lib/coach-chat-context";

describe("coach walkthroughs", () => {
  it("maps each main page to its tour", () => {
    expect(tourKeyFor("/")).toBe("home");
    expect(tourKeyFor("/workout")).toBe("workout");
    expect(tourKeyFor("/meals")).toBe("meals");
    expect(tourKeyFor("/progress/")).toBe("progress");
    expect(tourKeyFor("/workout/custom")).toBeNull();
    expect(tourKeyFor("/cardio")).toBe("cardio");
    expect(tourKeyFor("/settings")).toBeNull();
    expect(tourKeyFor("/home")).toBeNull();
  });

  it("keeps tours brief", () => {
    for (const t of Object.values(TOURS)) {
      expect(t.steps.length).toBeGreaterThan(0);
      expect(t.steps.length).toBeLessThanOrEqual(6);
      for (const s of t.steps) expect(s.text.length).toBeLessThanOrEqual(160);
    }
  });

  it("asks the Coach about the page in plain words", () => {
    expect(pageLabelFor("/meals")).toBe("Today");
    expect(askCoachDraft("/progress")).toContain("the Log page");
    expect(askCoachDraft("/goto-recipes")).toContain("the Goto recipes page");
    expect(askCoachDraft("/")).toContain("the Home page");
  });

  it("tour flags are never macro targets and stay out of the Coach prompt", () => {
    expect(isNonMacroPreferenceKey(tourSeenKey("home"))).toBe(true);
    expect(isHiddenFromCoachPrompt(tourSeenKey("home"))).toBe(true);
    expect(isHiddenFromCoachPrompt("tour_whistle_intro")).toBe(true);
  });

  it("stays off onboarding", () => {
    expect(tourHiddenOn("/onboarding")).toBe(true);
    expect(tourHiddenOn("/")).toBe(false);
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** data-tour="…" values in every .tsx under a folder (plain Node, works on Windows). */
function tourMarks(dir: string, out = new Set<string>()): Set<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) tourMarks(p, out);
    else if (p.endsWith(".tsx")) for (const m of Array.from(readFileSync(p, "utf8").matchAll(/data-tour="([a-z-]+)"/g))) out.add(m[1]!);
  }
  return out;
}

describe("tour targets", () => {
  it("every step's target is marked somewhere in the app", () => {
    const found = new Set([...Array.from(tourMarks("components")), ...Array.from(tourMarks("app"))]);
    for (const t of Object.values(TOURS)) {
      for (const s of t.steps) if (s.target) expect(found.has(s.target), `${t.page}: ${s.target}`).toBe(true);
    }
  });
});
