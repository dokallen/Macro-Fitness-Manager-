import type { ClaudeContentBlock } from "@/lib/coach-chat";

/** The prompt that turns an uploaded plan or a description into a program draft (Phase 3). */

/**
 * The reply shape (Phase 4.2: compact). Fields marked optional are left out
 * when empty; expandProgramReply fills them back in. A shorter reply is what
 * makes reading a plan fast: the time goes into writing the answer.
 */
export const PROGRAM_JSON_SHAPE = `{
  "name": string,
  "description": string (one short sentence),
  "suggestedWeeks": number,
  "progressionNote": string (one or two short sentences),
  "weightUnit": "lbs" | "kg" | "" (once, for the whole plan),
  "days": [
    {
      "name": string,
      "focus"?: string,
      "isRest"?: true,
      "cardio"?: { "parts": [{ "name": string, "options": [{ "label": string, "minutes"?: number }] }] },
      "exercises"?: [
        {
          "name": string (standard exercise name, e.g. "Dumbbell Bench Press"),
          "sets": number (leave out only when setTargets is given),
          "repMin": number (leave out only when setTargets is given),
          "repMax"?: number (only for a range),
          "setTargets"?: [{ "reps": number, "weight"?: number }],
          "restSeconds"?: number,
          "increment"?: number,
          "startWeight"?: number,
          "notes"?: string,
          "alternates"?: [string],
          "supersetGroup"?: number
        }
      ]
    }
  ]
}`;

export function buildProgramSystemPrompt(mode: "upload" | "coach"): string {
  return [
    "You are a strength coach turning a workout plan into structured data.",
    mode === "upload"
      ? "The user attached their current plan (photo, screenshot, PDF or text). Keep their exercises, order, sets and reps exactly as written. Do not add or remove exercises. Only fill in what the plan leaves out."
      : "The user described what they want. Design a sensible plan for their goal, schedule and equipment.",
    "Rules:",
    "- Use a standard, specific name for each exercise (equipment + movement, e.g. \"Barbell Back Squat\", \"Cable Lat Pulldown\"), so a form video can be found for it.",
    "- Reps: a fixed number is repMin only (e.g. \"repMin\":8). A range like 8-12 is repMin 8, repMax 12.",
    "- setTargets: only when the sets differ from each other (e.g. a pyramid 10/8/6, or different weights per set): one entry per set with its reps, and weight only if stated. Then leave out sets, repMin and repMax.",
    "- increment: how much weight to add once every set reaches the top reps. Base it on the exercise (smaller for upper body and isolation, larger for lower body) and the user's profile. Leave it out for bodyweight or timed work.",
    "- startWeight: only if the plan states one.",
    "- restSeconds: only if the plan states one" + (mode === "coach" ? " or you are designing the plan." : "."),
    "- supersetGroup: exercises done back to back as a superset (e.g. A1/A2, \"superset\", \"SS\", or grouped with letters) share the same number (1, 2, 3... within a day) and are listed next to each other. Leave it out for exercises done on their own." + (mode === "coach" ? " Use supersets only when they suit the user's goal, time or request." : " Only mark supersets the plan shows."),
    "- alternates: when the plan says to switch an exercise with another one week to week (e.g. \"switch dumbbell bench press with barbell bench\"), give the other version(s) here by standard name. The user picks one each week.",
    "- notes: only for something else the plan says about that exercise (e.g. a substitute if they can't do it), in a few words.",
    "- weightUnit: the user's unit from their profile when known, else \"\".",
    "- suggestedWeeks: how long to follow this plan before changing it (typically 6–12 weeks), based on the plan and the user's goal.",
    "- progressionNote: build reps within the range, add the increment when every set hits the top, and when to expect a lighter week if any.",
    "- Day names: what the day trains (e.g. \"Chest & Triceps\", \"Abs & Cardio\"), never a weekday. Days are done in order, not on set weekdays. If the plan lists weekdays, keep its order and name each day by its focus.",
    "- Rest days: {\"name\":\"Rest\",\"isRest\":true} with no exercises.",
    "- Cardio days (cardio or core work given as time or choices, not sets x reps, e.g. \"20 mins core, then 1 hour low intensity cardio or 45 mins HIIT\"): no exercises; give cardio.parts in the plan's order, each a part name (e.g. \"Core\", \"Cardio\") with its options in the plan's own words and minutes (e.g. {\"label\":\"1 hr low intensity\",\"minutes\":60}). Never invent sets or exercises for these days.",
    "- Leave out every optional field (marked ?) that would be empty, null, false or 0. Always give sets and repMin unless setTargets is given.",
    "Reply with ONLY minified JSON on one line (no spaces, line breaks or other text), in this shape:",
    PROGRAM_JSON_SHAPE,
  ].join("\n");
}

/**
 * Fills the compact reply back out (Phase 4.2): the plan's weight unit on
 * every exercise, a fixed rep count as repMin = repMax, and the set count and
 * rep range from per-set targets (which win over any sets/repMin/repMax
 * given). Everything else missing gets the schema's
 * default. Anything that isn't the expected shape is passed through for the
 * schema to reject.
 */
export function expandProgramReply(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const plan = raw as Record<string, unknown>;
  const unit = typeof plan.weightUnit === "string" ? plan.weightUnit : "";
  if (!Array.isArray(plan.days)) return raw;
  const days = plan.days.map((d) => {
    if (!d || typeof d !== "object" || !Array.isArray((d as { exercises?: unknown }).exercises)) return d;
    const day = d as Record<string, unknown> & { exercises: unknown[] };
    return {
      ...day,
      exercises: day.exercises.map((e) => {
        if (!e || typeof e !== "object") return e;
        const x = { ...(e as Record<string, unknown>) };
        if (x.weightUnit === undefined) x.weightUnit = unit;
        const targets = Array.isArray(x.setTargets) ? (x.setTargets as { reps?: unknown }[]) : null;
        const targetReps = targets?.map((t) => t?.reps).filter((r): r is number => typeof r === "number") ?? [];
        // Per-set targets decide the set count and rep range (as when saving).
        if (targets && targetReps.length === targets.length && targets.length > 0) {
          x.sets = targets.length;
          x.repMin = Math.min(...targetReps);
          x.repMax = Math.max(...targetReps);
        }
        if (x.repMax === undefined && typeof x.repMin === "number") x.repMax = x.repMin;
        if (x.repMin === undefined && typeof x.repMax === "number") x.repMin = x.repMax;
        return x;
      }),
    };
  });
  const { weightUnit: _unit, ...rest } = plan;
  void _unit;
  return { ...rest, days };
}

export function buildProgramUserText(profile: Record<string, string | number>, text: string | null): string {
  return [
    `User profile (JSON): ${JSON.stringify(profile)}`,
    text ? `Plan or request from the user:\n${text}` : "The plan is attached.",
  ].join("\n\n");
}

/** Pulls the JSON object out of a reply that may be wrapped in a code fence. */
export function extractJson(reply: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(reply);
  const raw = (fenced?.[1] ?? reply).trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Turns a data URL into a Claude content block (image or PDF). */
export function fileBlock(dataUrl: string): ClaudeContentBlock | null {
  const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) return null;
  const mediaType = m[1]!.toLowerCase();
  const data = m[2]!.replace(/\s/g, "");
  if (mediaType === "application/pdf") return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  if (["image/jpeg", "image/png", "image/gif", "image/webp"].includes(mediaType)) {
    return { type: "image", source: { type: "base64", media_type: mediaType, data } };
  }
  return null;
}

