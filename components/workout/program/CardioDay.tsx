"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { NumberStepper } from "@/components/ui/number-stepper";
import { CardioYouTube } from "@/components/workout/program/CardioYouTube";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { channelFromNote, videoIdFromNote, videoNote, type CardioPart, type CardioPlan, type CardioVideo } from "@/lib/workouts/cardio";
import type { ExerciseSuggestion } from "@/lib/workouts/suggestions";
import { normalizeExerciseName } from "@/lib/workouts/youtube";

type Log = { id: string; part: string; option: string; type: string; minutes: number | null; notes: string | null };
type Chosen = { name: string; detail: string; videoId: string | null; channel: string };
type MetricRow = { key: string; value: string; unit: string };

/** Start of the user's local day, as an ISO time (for "logged today"). */
function startOfToday(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

/**
 * A cardio day of the program (Phase 4.4): each part (e.g. Core, Cardio)
 * with its options, Coach's picks, "type your own", "<Part> on YouTube", and
 * a quick log. Logs go to cardio_sessions (the Cardio tab) linked to this
 * program day; the first log also starts today's workout (streak, next day).
 */
export function CardioDay({
  dayId,
  dayNumber,
  title,
  plan,
  userId,
  ensureSession,
  onLogsChange,
  onLogFailed,
}: {
  dayId: string;
  dayNumber: number;
  title: string;
  plan: CardioPlan;
  userId: string;
  ensureSession: () => Promise<string | null>;
  /** How many parts are logged today (0 = nothing; the workout may be cleared). */
  onLogsChange: (count: number) => void;
  /** A log failed to save: drop today's workout if it's still empty. */
  onLogFailed: () => void;
}) {
  const supabase = useMemo(() => createBrowserSupabaseClient(), []);
  const [today, setTodayState] = useState<Log[]>([]);
  // Latest logs for callbacks that finish later (two parts logged quickly).
  const todayRef = useRef<Log[]>([]);
  const setToday = (next: Log[]) => {
    todayRef.current = next;
    setTodayState(next);
    onLogsChange(next.length);
  };
  /** Last time, by part and by "part|option" (before today). */
  const [last, setLast] = useState<Record<string, Log>>({});

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("cardio_sessions")
      .select("id, logged_at, type, duration_minutes, notes, plan_part, plan_option")
      .eq("user_id", userId)
      .eq("program_day_id", dayId)
      .order("logged_at", { ascending: false })
      .limit(40);
    const since = startOfToday();
    const rows = (data ?? []).map((r) => ({
      id: r.id,
      at: r.logged_at,
      part: r.plan_part ?? "",
      option: r.plan_option ?? "",
      type: r.type,
      minutes: r.duration_minutes === null ? null : Number(r.duration_minutes),
      notes: r.notes,
    }));
    setToday(rows.filter((r) => r.at >= since));
    const lastBy: Record<string, Log> = {};
    for (const r of rows) {
      if (r.at >= since || !r.part) continue;
      lastBy[r.part] ??= r;
      lastBy[`${r.part}|${r.option}`] ??= r;
    }
    setLast(lastBy);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, dayId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(log: Log) {
    const { error } = await supabase.from("cardio_sessions").delete().eq("id", log.id);
    if (error) return void toast.error(error.message);
    setToday(todayRef.current.filter((t) => t.id !== log.id));
  }

  async function logPart(part: CardioPart, option: string, chosen: Chosen, minutes: number | null, metrics: MetricRow[]): Promise<boolean> {
    const rows: { key: string; value: number; unit: string }[] = [];
    for (const m of metrics) {
      if (!m.key.trim() && !m.value.trim()) continue;
      const v = Number(m.value);
      if (!m.key.trim() || !Number.isFinite(v)) {
        toast.error("Each extra number needs a name and a value.");
        return false;
      }
      rows.push({ key: m.key.trim().slice(0, 40), value: v, unit: m.unit.trim().slice(0, 20) });
    }
    const sid = await ensureSession();
    if (!sid) return false;
    const { data, error } = await supabase
      .from("cardio_sessions")
      .insert({
        user_id: userId,
        logged_at: new Date().toISOString(),
        type: chosen.name.slice(0, 80),
        duration_minutes: minutes,
        notes: chosen.videoId ? videoNote(chosen.videoId, chosen.channel) : chosen.detail || null,
        program_day_id: dayId,
        plan_part: part.name,
        plan_option: option,
      })
      .select("id")
      .single();
    if (error || !data) {
      toast.error(error?.message ?? "Couldn't log it.");
      if (!todayRef.current.length) onLogFailed();
      return false;
    }
    if (rows.length) {
      const { error: mErr } = await supabase.from("cardio_metrics").insert(rows.map((r) => ({ ...r, cardio_session_id: data.id })));
      if (mErr) toast.error(`Logged, but the extra numbers didn't save: ${mErr.message}`);
    }
    setToday([
      ...todayRef.current,
      { id: data.id, part: part.name, option, type: chosen.name, minutes, notes: chosen.videoId ? videoNote(chosen.videoId, chosen.channel) : null },
    ]);
    toast.success(`${part.name} logged.`);
    return true;
  }

  return (
    <div className="space-y-2">
      {plan.parts.map((part, i) => (
        <CardioPartCard
          key={`${i}-${part.name}`}
          part={part}
          dayNumber={dayNumber}
          title={title}
          userId={userId}
          logged={today.filter((t) => t.part === part.name)}
          last={last[part.name] ?? null}
          lastFor={(option) => last[`${part.name}|${option}`] ?? null}
          onLog={logPart}
          onRemove={remove}
        />
      ))}
    </div>
  );
}

function CardioPartCard({
  part,
  dayNumber,
  title,
  userId,
  logged,
  last,
  lastFor,
  onLog,
  onRemove,
}: {
  part: CardioPart;
  lastFor: (option: string) => Log | null;
  dayNumber: number;
  title: string;
  userId: string;
  logged: Log[];
  last: Log | null;
  onLog: (part: CardioPart, option: string, chosen: Chosen, minutes: number | null, metrics: MetricRow[]) => Promise<boolean>;
  onRemove: (log: Log) => Promise<void>;
}) {
  const startOption = Math.max(0, last ? part.options.findIndex((o) => o.label === last.option) : 0);
  const [optionIdx, setOptionIdx] = useState(startOption);
  const option = part.options[optionIdx] ?? part.options[0]!;
  const [picks, setPicks] = useState<ExerciseSuggestion[] | null>(null);
  const [pickError, setPickError] = useState("");
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [typing, setTyping] = useState(false);
  const [own, setOwn] = useState("");
  const [minutes, setMinutes] = useState<number | null>(option.minutes);
  const [metrics, setMetrics] = useState<MetricRow[]>([]);
  const [youtube, setYoutube] = useState(false);
  const [busy, setBusy] = useState(false);

  // Last time's option and workout come first when the page opens.
  useEffect(() => {
    setOptionIdx(startOption);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.id]);

  useEffect(() => {
    setMinutes(option.minutes);
    setTyping(false);
    setOwn("");
    let live = true;
    setPicks(null);
    setPickError("");
    void fetch("/api/exercise-suggestions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Each day number gets its own picks, so cardio days can differ.
      body: JSON.stringify({ purpose: "cardio", anchor: `Day ${dayNumber} · ${part.name}: ${option.label}`, focus: title, dayExercises: [] }),
    })
      .then(async (r) => {
        const b = (await r.json().catch(() => ({}))) as { suggestions?: ExerciseSuggestion[]; error?: string };
        if (!live) return;
        if (r.ok && b.suggestions) setPicks(b.suggestions);
        else {
          setPicks([]);
          setPickError(b.error ?? "Coach's picks aren't available right now.");
        }
      })
      .catch(() => {
        if (live) {
          setPicks([]);
          setPickError("Coach's picks aren't available right now.");
        }
      });
    return () => {
      live = false;
    };
  }, [dayNumber, part.name, option.label, option.minutes, title]);

  // What was done last time with this option is listed first and picked.
  const lastHere = lastFor(option.label);
  const lastVideo = videoIdFromNote(lastHere?.notes);
  const list: (ExerciseSuggestion & { lastTime?: boolean; videoId?: string | null })[] = (() => {
    const base = (picks ?? []).map((p) => ({ ...p }));
    if (!lastHere) return base;
    const i = base.findIndex((p) => normalizeExerciseName(p.name) === normalizeExerciseName(lastHere.type));
    const mark = { name: lastHere.type, reason: i >= 0 ? base[i]!.reason : "", lastTime: true, videoId: lastVideo };
    return [mark, ...base.filter((_, k) => k !== i)];
  })();

  useEffect(() => {
    if (lastHere && !chosen) {
      setChosen({ name: lastHere.type, detail: "", videoId: lastVideo, channel: channelFromNote(lastHere.notes) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastHere?.id]);

  const heading = part.options.length === 1 ? `${part.name} · ${part.options[0]!.label}` : part.name;

  async function log() {
    const pick: Chosen | null = typing ? (own.trim() ? { name: own.trim(), detail: "", videoId: null, channel: "" } : null) : chosen;
    if (!pick) return void toast.error("Pick a workout or type your own.");
    if (minutes !== null && (minutes < 1 || minutes > 600)) return void toast.error("Minutes: 1–600.");
    setBusy(true);
    try {
      if (await onLog(part, option.label, pick, minutes, metrics)) {
        setMetrics([]);
      }
    } finally {
      setBusy(false);
    }
  }

  const row = (selected: boolean) =>
    `block w-full rounded-lg px-3 py-2 text-left ${selected ? "border border-[var(--accent)] bg-[var(--surface2)]" : "border border-transparent"}`;

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-[var(--surface)] p-3">
      <p className="text-sm font-semibold text-foreground">{heading}</p>

      {logged.map((l) => (
        <div key={l.id} className="flex items-center gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm">
          <span className="text-[var(--accent)]">✓</span>
          <span className="min-w-0 flex-1 truncate text-foreground">
            {l.type}
            {l.minutes ? ` · ${l.minutes} min` : ""}
          </span>
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => void onRemove(l)}>
            Delete
          </button>
        </div>
      ))}

      {part.options.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={`${part.name} option`}>
          {part.options.map((o, i) => (
            <button
              key={`${i}-${o.label}`}
              type="button"
              role="radio"
              aria-checked={i === optionIdx}
              className={`rounded-full border px-3 py-1 text-xs ${
                i === optionIdx ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-border text-foreground"
              }`}
              onClick={() => {
                setOptionIdx(i);
                setChosen(null);
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="space-y-1" role="radiogroup" aria-label="Coach's picks">
        <p className="text-xs text-muted-foreground">Coach&apos;s picks</p>
        {picks === null && !lastHere ? <p className="px-1 text-sm text-muted-foreground">Coach is picking…</p> : null}
        {pickError ? <p className="px-1 text-xs text-muted-foreground">{pickError}</p> : null}
        {list.map((p, i) => {
          const on = !typing && chosen?.name === p.name;
          return (
            <button
              key={`${i}-${p.name}`}
              type="button"
              role="radio"
              aria-checked={on}
              className={row(on)}
              onClick={() => {
                setTyping(false);
                setChosen({
                  name: p.name,
                  detail: p.reason,
                  videoId: p.videoId ?? null,
                  channel: p.lastTime ? channelFromNote(lastHere?.notes) : "",
                });
              }}
            >
              <span className="block text-sm text-foreground">{p.name}</span>
              <span className="block text-xs text-muted-foreground">
                {[p.reason, p.lastTime ? "Did this last time." : ""].filter(Boolean).join(" ")}
              </span>
            </button>
          );
        })}
        {typing ? (
          <input
            className="h-10 w-full rounded-md border border-[var(--accent)] bg-transparent px-2 text-base text-foreground"
            aria-label="Type your own workout"
            placeholder="e.g. Stair climber"
            autoFocus
            maxLength={80}
            value={own}
            onChange={(e) => setOwn(e.target.value)}
          />
        ) : (
          <button type="button" className={row(false)} onClick={() => setTyping(true)}>
            <span className="text-sm text-foreground">✏️ Type your own</span>
          </button>
        )}
      </div>

      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left text-sm text-foreground"
        onClick={() => setYoutube(true)}
      >
        <svg viewBox="0 0 24 24" className="size-5 shrink-0" aria-hidden>
          <path
            fill="#FF0000"
            d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8z"
          />
          <path fill="#fff" d="M9.6 15.6 15.8 12 9.6 8.4z" />
        </svg>
        <span className="flex-1">{part.name} on YouTube</span>
        <span className="text-muted-foreground" aria-hidden>
          ›
        </span>
      </button>
      {chosen?.videoId && !typing ? <p className="px-1 text-xs text-muted-foreground">Video picked: {chosen.name}</p> : null}

      <div className="flex items-center gap-2">
        <span className="flex-1 text-xs text-muted-foreground">Minutes</span>
        <div className="w-36">
          <NumberStepper ariaLabel={`${part.name} minutes`} value={minutes} step={5} min={1} max={600} allowEmpty onChange={setMinutes} />
        </div>
      </div>
      {metrics.map((m, i) => (
        <div key={i} className="grid grid-cols-[1fr_5rem_4rem_1.5rem] items-center gap-2">
          <input
            className="h-9 min-w-0 rounded-md border border-border bg-transparent px-2 text-sm text-foreground"
            placeholder="e.g. Avg heart rate"
            aria-label="Name"
            value={m.key}
            onChange={(e) => setMetrics((x) => x.map((r, k) => (k === i ? { ...r, key: e.target.value } : r)))}
          />
          <input
            className="h-9 min-w-0 rounded-md border border-border bg-transparent px-2 text-center text-sm text-foreground"
            inputMode="decimal"
            placeholder="Value"
            aria-label="Value"
            value={m.value}
            onChange={(e) => setMetrics((x) => x.map((r, k) => (k === i ? { ...r, value: e.target.value } : r)))}
          />
          <input
            className="h-9 min-w-0 rounded-md border border-border bg-transparent px-2 text-center text-sm text-foreground"
            placeholder="Unit"
            aria-label="Unit"
            value={m.unit}
            onChange={(e) => setMetrics((x) => x.map((r, k) => (k === i ? { ...r, unit: e.target.value } : r)))}
          />
          <button type="button" aria-label="Remove" className="text-muted-foreground" onClick={() => setMetrics((x) => x.filter((_, k) => k !== i))}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" className="text-xs text-[var(--accent)]" onClick={() => setMetrics((x) => [...x, { key: "", value: "", unit: "" }])}>
        + Add avg heart rate, distance…
      </button>
      <Button type="button" className="w-full" disabled={busy} onClick={() => void log()}>
        {busy ? "Saving…" : `Log ${part.name.toLowerCase()}`}
      </Button>

      <CardioYouTube
        open={youtube}
        title={`${part.name} on YouTube`}
        optionLabel={option.label}
        query={`${option.label} ${part.name}`}
        minutes={option.minutes}
        lastVideoId={lastVideo}
        userId={userId}
        onClose={() => setYoutube(false)}
        onPick={(v: CardioVideo) => {
          setTyping(false);
          setChosen({ name: v.title.slice(0, 80), detail: "", videoId: v.videoId, channel: v.channel });
          if (v.minutes) setMinutes(v.minutes);
          setYoutube(false);
        }}
      />
    </div>
  );
}
