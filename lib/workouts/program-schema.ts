import { z } from "zod";

import { cardioPlanSchema } from "@/lib/workouts/cardio";

/** A plan as read from an upload or written by the Coach, before saving (Phase 3). */
/** One planned set: its own reps and (optional) weight. */
export const setTargetSchema = z.object({
  reps: z.number().int().min(1).max(100),
  weight: z.number().min(0).max(2000).nullable().default(null),
});
export type SetTarget = z.infer<typeof setTargetSchema>;

export const programExerciseSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sets: z.number().int().min(1).max(20),
    repMin: z.number().int().min(1).max(100),
    repMax: z.number().int().min(1).max(100),
    // Left out by the Coach when empty (Phase 4.2: shorter replies read faster).
    restSeconds: z.number().int().min(0).max(1800).nullable().default(null),
    increment: z.number().positive().max(100).nullable().default(null),
    startWeight: z.number().min(0).max(2000).nullable().default(null),
    weightUnit: z.string().trim().max(10).default(""),
    notes: z.string().trim().max(300).default(""),
    /** Optional per-set targets (Phase 3.11). Null = sets x rep range. */
    setTargets: z.array(setTargetSchema).min(1).max(20).nullable().default(null),
    /** Exercises of a day with the same number are one superset (Phase 4.1). Null = on its own. */
    /** Anything that isn't a whole number 1–30 (missing, 0, "A1") counts as no superset. */
    /**
     * Other versions to do instead, one per program week (e.g. the barbell
     * version of a dumbbell press). The name above is the first option (Phase 4.3).
     */
    alternates: z.preprocess(
      // Lenient: keep up to 4 usable names rather than reject the whole plan.
      (v) =>
        Array.isArray(v)
          ? v
              .filter((a): a is string => typeof a === "string" && a.trim().length > 0 && a.trim().length <= 80)
              .map((a) => a.trim())
              .slice(0, 4)
          : [],
      z.array(z.string().min(1).max(80)).max(4)
    ),
    supersetGroup: z.preprocess(
      (v) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30 ? v : null),
      z.number().int().min(1).max(30).nullable()
    ),
  })
  .refine((e) => e.repMin <= e.repMax, { message: "repMin must be ≤ repMax", path: ["repMin"] });

export const programDaySchema = z.object({
  name: z.string().trim().min(1).max(60),
  focus: z.string().trim().max(120).default(""),
  isRest: z.boolean().default(false),
  exercises: z.array(programExerciseSchema).max(30).default([]),
  /** A cardio day (Phase 4.4): what to do, in parts with options. Unusable = none. */
  cardio: z.preprocess((v) => (cardioPlanSchema.safeParse(v).success ? v : null), cardioPlanSchema.nullable()),
});

export const programDraftSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(600).default(""),
  /** The Coach's suggestion; the user confirms or changes it. */
  suggestedWeeks: z.number().int().min(1).max(52),
  progressionNote: z.string().trim().max(600).default(""),
  days: z.array(programDaySchema).min(1).max(14),
});

export type ProgramDraft = z.infer<typeof programDraftSchema>;
export type ProgramExerciseDraft = z.infer<typeof programExerciseSchema>;

/** Saving: the draft plus what the user confirmed. */
export const saveProgramSchema = z.object({
  draft: programDraftSchema,
  source: z.enum(["upload", "coach", "manual"]),
  lengthWeeks: z.number().int().min(1).max(52),
  startDate: z.iso.date(),
  /** Required to replace an active program before it ends (the plan is locked). */
  replaceReason: z.string().trim().min(3).max(300).optional(),
});

/** Days that train, in order; rest days kept for the rotation. */
export function trainingDays(draft: ProgramDraft): number {
  return draft.days.filter((d) => !d.isRest).length;
}
