import type { ClaudeContentBlock } from "@/lib/coach-chat";

/** The prompt that turns an uploaded plan or a description into a program draft (Phase 3). */

export const PROGRAM_JSON_SHAPE = `{
  "name": "string",
  "description": "string",
  "suggestedWeeks": number,
  "progressionNote": "string",
  "days": [
    {
      "name": "string",
      "focus": "string",
      "isRest": boolean,
      "exercises": [
        {
          "name": "string (standard exercise name, e.g. \\"Dumbbell Bench Press\\")",
          "sets": number,
          "repMin": number,
          "repMax": number,
          "restSeconds": number or null,
          "increment": number or null,
          "startWeight": number or null,
          "weightUnit": "lbs" | "kg" | "",
          "notes": "string",
          "setTargets": [{ "reps": number, "weight": number or null }] or null,
          "supersetGroup": number or null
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
    "- Reps: a fixed number becomes repMin = repMax. A range like 8-12 becomes repMin 8, repMax 12.",
    "- increment: how much weight to add once every set reaches repMax. Base it on the exercise (smaller for upper body and isolation, larger for lower body) and the user's profile. null for bodyweight or timed work.",
    "- startWeight: only if the plan states one; otherwise null (the user finds it in the first session).",
    "- setTargets: only when the sets differ from each other (e.g. a pyramid 10/8/6, or different weights per set): one entry per set with its reps and weight (weight null if not stated). Then sets = the number of entries, repMin/repMax = the lowest/highest reps. Otherwise null.",
    "- supersetGroup: exercises done back to back as a superset (e.g. A1/A2, \"superset\", \"SS\", or grouped with letters) share the same number (1, 2, 3... within a day) and are listed next to each other. Exercises done on their own: null." + (mode === "coach" ? " Use supersets only when they suit the user's goal, time or request." : " Only mark supersets the plan shows."),
    "- weightUnit: the user's unit from their profile when known, else \"\".",
    "- suggestedWeeks: how long to follow this plan before changing it (typically 6–12 weeks), based on the plan and the user's goal.",
    "- progressionNote: one or two plain sentences: build reps within the range, add the increment when every set hits the top, and when to expect a lighter week if any.",
    "- Mark rest days with isRest true and no exercises.",
    "Reply with ONLY the JSON, no other text, in exactly this shape:",
    PROGRAM_JSON_SHAPE,
  ].join("\n");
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

