/**
 * Height in onboarding (Phase 3.9): feet + inches or centimeters, combined into
 * the profile's height text (e.g. 5'7" or 170 cm). Blank fields mean not given;
 * nothing is filled in for the user.
 */
export function heightText(
  mode: "ftin" | "cm",
  ft: string,
  inch: string,
  cm: string
): { value: string } | { error: string } | { empty: true } {
  if (mode === "cm") {
    if (!cm.trim()) return { empty: true };
    const n = Number(cm);
    if (!Number.isInteger(n) || n < 100 || n > 250) return { error: "Choose centimeters." };
    return { value: `${n} cm` };
  }
  if (!ft.trim() && !inch.trim()) return { empty: true };
  const f = Number(ft);
  const i = Number(inch);
  if (!ft.trim() || !Number.isInteger(f) || f < 1 || f > 8) return { error: "Choose feet." };
  // Inches must be chosen too ("0 in" is a choice), so a forgotten field isn't saved as 0.
  if (!inch.trim() || !Number.isInteger(i) || i < 0 || i > 11) return { error: "Choose inches." };
  return { value: `${f}'${i}"` };
}

/** Dropdown choices (no preselected value: each list starts on a blank option). */
export const HEIGHT_FEET = [3, 4, 5, 6, 7, 8] as const;
export const HEIGHT_INCHES = Array.from({ length: 12 }, (_, i) => i);
export const HEIGHT_CM = Array.from({ length: 251 - 100 }, (_, i) => 100 + i);
