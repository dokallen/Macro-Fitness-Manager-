import { describe, expect, it } from "vitest";

import { heightText } from "@/lib/onboarding/height";

describe("onboarding height", () => {
  it("combines feet and inches", () => {
    expect(heightText("ftin", "5", "7", "")).toEqual({ value: `5'7"` });
    expect(heightText("ftin", "6", "0", "")).toEqual({ value: `6'0"` });
    expect(heightText("ftin", "6", "", "")).toEqual({ error: "Choose inches." });
  });
  it("centimeters", () => {
    expect(heightText("cm", "", "", "170")).toEqual({ value: "170 cm" });
    expect(heightText("cm", "", "", "99")).toHaveProperty("error");
  });
  it("blank is not given; bad numbers are explained", () => {
    expect(heightText("ftin", "", "", "")).toEqual({ empty: true });
    expect(heightText("ftin", "", "7", "")).toHaveProperty("error");
    expect(heightText("ftin", "5", "12", "")).toHaveProperty("error");
    expect(heightText("ftin", "5.5", "", "")).toHaveProperty("error");
  });
});
