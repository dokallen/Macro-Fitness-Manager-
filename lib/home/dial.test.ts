import { describe, expect, it } from "vitest";

import { dialPoint } from "@/lib/home/dial";

describe("home dial touch math", () => {
  // The dial is 280px; Home shrinks it to 76% on a small phone.
  const scaled = { left: 100, top: 200, width: 280 * 0.76, height: 280 * 0.76 };
  const cx = 100 + (280 * 0.76) / 2;
  const cy = 200 + (280 * 0.76) / 2;

  it("measures from the real center when shrunk", () => {
    expect(dialPoint(scaled, cx, cy).dist).toBeCloseTo(0);
    expect(dialPoint(scaled, cx + 10, cy).angle).toBeCloseTo(0);
    expect(dialPoint(scaled, cx, cy + 10).angle).toBeCloseTo(90);
  });

  it("a clockwise drag around the ring keeps increasing the angle and stays out of the center zone", () => {
    const rUnscaled = 95; // where the buttons sit
    const r = rUnscaled * 0.76;
    let last = -Infinity;
    for (const deg of [-60, -30, 0, 30, 60, 90, 120]) {
      const rad = (deg * Math.PI) / 180;
      const p = dialPoint(scaled, cx + r * Math.cos(rad), cy + r * Math.sin(rad));
      expect(p.angle).toBeGreaterThan(last);
      last = p.angle;
      // Distance is in unscaled units: a finger on the ring is ~95, never "near center" (< 80).
      expect(p.dist).toBeCloseTo(rUnscaled);
    }
  });

  it("works unscaled too", () => {
    const full = { left: 0, top: 0, width: 280, height: 280 };
    expect(dialPoint(full, 140 + 95, 140)).toMatchObject({ lx: 235, ly: 140 });
  });
});
