import { z } from "zod";

/**
 * Cardio days in a program (Phase 4.4): what the plan says to do, in parts
 * (e.g. Core, Cardio), each with one or more options (e.g. "1 hr low
 * intensity" or "45 min HIIT"). All of it comes from the plan or the user.
 */
export const cardioOptionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  minutes: z.number().int().min(1).max(600).nullable().default(null),
});
export const cardioPartSchema = z.object({
  name: z.string().trim().min(1).max(60),
  options: z.array(cardioOptionSchema).min(1).max(6),
});
export const cardioPlanSchema = z.object({ parts: z.array(cardioPartSchema).min(1).max(6) });

export type CardioOption = z.infer<typeof cardioOptionSchema>;
export type CardioPart = z.infer<typeof cardioPartSchema>;
export type CardioPlan = z.infer<typeof cardioPlanSchema>;

/** A stored or read cardio plan; anything unusable counts as none. */
export function parseCardioPlan(v: unknown): CardioPlan | null {
  const r = cardioPlanSchema.safeParse(v);
  return r.success ? r.data : null;
}

/** "Core · 20 min" / "Cardio · 1 hr low intensity or 45 min HIIT". */
export function cardioPartSummary(p: CardioPart): string {
  return `${p.name} · ${p.options.map((o) => o.label).join(" or ")}`;
}

export function cardioSummary(plan: CardioPlan): string {
  return plan.parts.map(cardioPartSummary).join("; ");
}

/** The user's favorite YouTube channels (Settings). Not a macro: profile_ prefix. */
export const VIDEO_CHANNELS_KEY = "profile_video_channels";

/** Reads the saved list (a JSON array, or one name per line/comma). */
export function readVideoChannels(prefs: readonly { key: string; value: string | null }[]): string[] {
  const raw = prefs.find((p) => p.key === VIDEO_CHANNELS_KEY)?.value?.trim() ?? "";
  if (!raw) return [];
  let list: unknown = null;
  try {
    list = JSON.parse(raw);
  } catch {
    list = raw.split(/[\n,]/);
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim().slice(0, 60))
    .filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))
    .slice(0, 10);
}

/** Channels offered as suggestions in Settings (the user picks their own). */
export const SUGGESTED_VIDEO_CHANNELS = [
  "Juice & Toya",
  "BullyJuice",
  "Walk at Home",
  "growwithjo",
  "Heather Robertson",
  "Sydney Cummings Houdyshell",
] as const;

/** Saves the list as a JSON array (the value stored in user_preferences). */
export function writeVideoChannels(list: readonly string[]): string {
  return JSON.stringify(readVideoChannels([{ key: VIDEO_CHANNELS_KEY, value: JSON.stringify(list) }]));
}

/** Cache key text for a video of a follow-along workout (kept apart from form videos). */
export function workoutVideoKey(name: string, channel?: string | null): string {
  return `${name} follow along${channel ? ` ${channel}` : ""}`.slice(0, 80);
}

/** The YouTube search for a workout (follow-along), from a channel if given. */
export function workoutVideoQuery(name: string, channel?: string | null): string {
  return `${name}${channel ? ` ${channel}` : ""} follow along workout`.slice(0, 150);
}

/** A video shown on the "<Part> on YouTube" page. */
export type CardioVideo = { videoId: string; title: string; channel: string; minutes: number | null };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Does a video's channel match a favorite (ignoring case, spaces and "&")? */
export function channelMatches(videoChannel: string, favorite: string): boolean {
  const a = norm(videoChannel);
  const b = norm(favorite);
  if (!a || !b) return false;
  if (a === b) return true;
  // Partial matches only for names long enough not to match by accident.
  return Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a));
}

/**
 * The list for the YouTube page: favorites' videos first (only ones really
 * from that channel), then others; no repeats; the one done last time on top.
 */
export function mergeCardioVideos(
  favoriteResults: readonly { channel: string; videos: readonly CardioVideo[] }[],
  general: readonly CardioVideo[],
  lastVideoId: string | null,
  limit = 12
): CardioVideo[] {
  const out: CardioVideo[] = [];
  const seen = new Set<string>();
  const add = (v: CardioVideo) => {
    if (seen.has(v.videoId)) return;
    seen.add(v.videoId);
    out.push(v);
  };
  for (const f of favoriteResults) for (const v of f.videos) if (channelMatches(v.channel, f.channel)) add(v);
  for (const v of general) add(v);
  const last = lastVideoId ? out.findIndex((v) => v.videoId === lastVideoId) : -1;
  if (last > 0) out.unshift(...out.splice(last, 1));
  return out.slice(0, limit);
}

/** A YouTube link kept in a cardio log's notes, so "last time" can find the video. */
export function videoNote(videoId: string, channel: string): string {
  return `YouTube: ${channel ? `${channel} · ` : ""}https://youtu.be/${videoId}`;
}

/** The channel from a log's notes, if it was a YouTube workout with one. */
export function channelFromNote(notes: string | null | undefined): string {
  const m = /^YouTube: (.+?) · https:\/\/youtu\.be\//.exec(notes ?? "");
  return m?.[1] ?? "";
}

/** The video id from a log's notes, if it was a YouTube workout. */
export function videoIdFromNote(notes: string | null | undefined): string | null {
  const m = /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(notes ?? "");
  return m?.[1] ?? null;
}

const WEEKDAY = /^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|nesday|sday|urday|rsday)?\.?$/i;

/**
 * What a day is called on screen (Phase 4.4): days run in order, so a
 * weekday heading copied from a plan ("Monday") gives way to what the day
 * trains ("Chest & Triceps") when the plan has it.
 */
export function dayTitle(name: string, focus: string | null | undefined): string {
  return WEEKDAY.test(name.trim()) && focus?.trim() ? focus.trim() : name;
}
