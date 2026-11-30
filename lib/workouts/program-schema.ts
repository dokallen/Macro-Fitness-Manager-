import { z } from "zod";

/** A plan as read from an upload or written by the Coach, before saving (Phase 3). */
/** One planned set: its own reps and (optional) weight. */
export const setTargetSchema = z.object({
  reps: z.number().int().min(1).max(100),
  weight: z.number().min(0).max(2000).nullable(),
});
export type SetTarget = z.infer<typeof setTargetSchema>;

export const programExerciseSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sets: z.number().int().min(1).max(20),
    repMin: z.number().int().min(1).max(100),
    repMax: z.number().int().min(1).max(100),
    restSeconds: z.number().int().min(0).max(1800).nullable(),
    increment: z.number().positive().max(100).nullable(),
    startWeight: z.number().min(0).max(2000).nullable(),
    weightUnit: z.string().trim().max(10),
    notes: z.string().trim().max(300),
    /** Optional per-set targets (Phase 3.11). Null = sets x rep range. */
    setTargets: z.array(setTargetSchema).min(1).max(20).nullable().default(null),
    /** Exercises of a day with the same number are one superset (Phase 4.1). Null = on its own. */
    /** Anything that isn't a whole number 1–30 (missing, 0, "A1") counts as no superset. */
    supersetGroup: z.preprocess(
      (v) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30 ? v : null),
      z.number().int().min(1).max(30).nullable()
    ),
  })
  .refine((e) => e.repMin <= e.repMax, { message: "repMin must be ≤ repMax", path: ["repMin"] });

export const programDaySchema = z.object({
  name: z.string().trim().min(1).max(60),
  focus: z.string().trim().max(120),
  isRest: z.boolean(),
  exercises: z.array(programExerciseSchema).max(30),
});

export const programDraftSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(600),
  /** The Coach's suggestion; the user confirms or changes it. */
  suggestedWeeks: z.number().int().min(1).max(52),
  progressionNote: z.string().trim().max(600),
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
