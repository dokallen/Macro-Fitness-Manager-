"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { NumberStepper } from "@/components/ui/number-stepper";
import { knownExercise } from "@/lib/workouts/exercise-search";
import type { ExerciseSuggestion, SuggestionPurpose } from "@/lib/workouts/suggestions";
import { normalizeExerciseName } from "@/lib/workouts/youtube";

export type PickedExercise = { name: string; sets: number | null; reps: number | null; weight: number | null; keepInPlan: boolean };

/** Picks already fetched this visit, so reopening is instant. */
const seen = new Map<string, ExerciseSuggestion[]>();

/**
 * Choose an exercise (Phase 4.3): Coach's picks for the purpose (superset
 * partners, replacements, or exercises for a day), or ✏️ type your own.
 * Takes the whole screen on a phone so typing can't land in the page behind.
 * With `withSets`, also asks sets, reps, weight and whether to keep it in the plan.
 */
export function ExercisePicker({
  open,
  title,
  subtitle,
  purpose,
  anchor,
  focus,
  dayExercises,
  withSets,
  confirmLabel,
  onCancel,
  onPick,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  purpose: SuggestionPurpose;
  /** The exercise (superset, swap) or day name (add) the picks are for. */
  anchor: string;
  focus?: string;
  /** Exercises already on the day: sent to the Coach and hidden from the picks. */
  dayExercises: readonly string[];
  withSets?: { unit: string } | null;
  confirmLabel: string;
  onCancel: () => void;
  onPick: (x: PickedExercise) => Promise<boolean> | boolean;
}) {
  const [picks, setPicks] = useState<ExerciseSuggestion[] | null>(null);
  const [pickError, setPickError] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [own, setOwn] = useState("");
  const [sets, setSets] = useState<number | null>(null);
  const [reps, setReps] = useState<number | null>(null);
  const [weight, setWeight] = useState<number | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const dayKey = dayExercises.join("|");

  useEffect(() => {
    if (!open) return;
    setChosen(null);
    setTyping(false);
    setOwn("");
    setSets(null);
    setReps(null);
    setWeight(null);
    setKeep(true);
    setPickError("");
    const opener = document.activeElement as HTMLElement | null;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancelRef.current();
      if (e.key === "Tab" && boxRef.current) {
        const items = Array.from(boxRef.current.querySelectorAll<HTMLElement>("input, button:not([disabled]), select"));
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    // The page behind stays put while this is open.
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      opener?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const cacheKey = `${purpose}:${normalizeExerciseName(anchor)}:${normalizeExerciseName(focus ?? "")}`;
    const hit = seen.get(cacheKey);
    if (hit) return void setPicks(hit);
    setPicks(null);
    let live = true;
    void fetch("/api/exercise-suggestions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose, anchor, focus, dayExercises: dayKey ? dayKey.split("|") : [] }),
    })
      .then(async (r) => {
        const b = (await r.json().catch(() => ({}))) as { suggestions?: ExerciseSuggestion[]; error?: string };
        if (!live) return;
        if (r.ok && b.suggestions?.length) {
          seen.set(cacheKey, b.suggestions);
          setPicks(b.suggestions);
        } else {
          setPicks([]);
          setPickError(b.error ?? "Coach's picks aren't available right now. Type your own instead.");
        }
      })
      .catch(() => {
        if (!live) return;
        setPicks([]);
        setPickError("Coach's picks aren't available right now. Type your own instead.");
      });
    return () => {
      live = false;
    };
  }, [open, purpose, anchor, focus, dayKey]);

  if (!open) return null;

  const onDay = new Set(dayExercises.map(normalizeExerciseName));
  const shown = (picks ?? []).filter((p) => !onDay.has(normalizeExerciseName(p.name)));

  async function confirm() {
    const typed = own.trim();
    if (!chosen && !typed) return void toast.error("Pick one of Coach's picks or type your own.");
    if (withSets) {
      if (sets === null || !Number.isInteger(sets) || sets < 1 || sets > 20) return void toast.error("Sets: 1–20.");
      if (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 100) return void toast.error("Reps: 1–100.");
      if (weight !== null && (weight < 0 || weight > 2000)) return void toast.error("Weight: 0–2000, or leave it blank.");
    }
    setBusy(true);
    try {
      let name = chosen ?? "";
      if (!chosen) {
        // Typed: match the exercise list, else the Coach standardizes it (falls back to what was typed).
        const library = (await import("@/lib/workouts/exercise-library.json")).default as string[];
        name = knownExercise(typed, library) ?? "";
        if (!name) {
          const res = await fetch("/api/exercise-name", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: typed }),
          }).catch(() => null);
          const body = ((await res?.json().catch(() => ({}))) ?? {}) as { name?: string };
          name = body.name?.trim() || typed;
          if (name !== typed) toast(`Saved as "${name}".`);
        }
      }
      if (onDay.has(normalizeExerciseName(name))) {
        return void toast.error(`${name} is already on this day.`);
      }
      await onPick({ name, sets, reps, weight, keepInPlan: keep });
    } finally {
      setBusy(false);
    }
  }

  const row = (selected: boolean) =>
    `block w-full rounded-xl border px-3 py-2 text-left ${selected ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-border"}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="picker-title"
      className="fixed inset-0 z-[400] flex justify-center bg-[var(--bg)] sm:items-center sm:bg-black/70 sm:p-4"
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        className="flex h-full w-full max-w-md flex-col bg-[var(--bg)] outline-none sm:h-auto sm:max-h-[90vh] sm:rounded-2xl sm:border sm:border-[var(--border)] sm:bg-[var(--surface)]"
      >
        <div className="flex items-start gap-2 border-b border-border p-4">
          <div className="min-w-0 flex-1">
            <h2 id="picker-title" className="text-base font-semibold text-[var(--text)]">
              {title}
            </h2>
            {subtitle ? <p className="text-sm text-[var(--text2)]">{subtitle}</p> : null}
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="space-y-2" role="radiogroup" aria-label="Coach's picks">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Coach&apos;s picks</p>
            {picks === null ? <p className="text-sm text-muted-foreground">Coach is picking…</p> : null}
            {pickError ? <p className="text-sm text-muted-foreground">{pickError}</p> : null}
            {shown.map((p) => (
              <button
                key={p.name}
                type="button"
                role="radio"
                aria-checked={chosen === p.name}
                className={row(chosen === p.name)}
                onClick={() => {
                  setChosen(p.name);
                  setTyping(false);
                  setOwn("");
                }}
              >
                <span className="block text-sm font-semibold text-foreground">{p.name}</span>
                {p.reason ? <span className="block text-xs text-muted-foreground">{p.reason}</span> : null}
              </button>
            ))}
            {typing ? (
              <input
                className="h-10 w-full rounded-md border border-[var(--accent)] bg-transparent px-2 text-base text-foreground"
                aria-label="Type your own exercise"
                placeholder="e.g. Pec Deck"
                autoFocus
                maxLength={80}
                value={own}
                onChange={(e) => setOwn(e.target.value)}
              />
            ) : (
              <button
                type="button"
                className={row(false)}
                onClick={() => {
                  setTyping(true);
                  setChosen(null);
                }}
              >
                <span className="text-sm text-foreground">✏️ Type your own</span>
              </button>
            )}
          </div>

          {withSets ? (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Sets</span>
                  <NumberStepper ariaLabel="sets" value={sets} min={1} max={20} allowEmpty onChange={setSets} />
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Reps</span>
                  <NumberStepper ariaLabel="reps" value={reps} min={1} max={100} allowEmpty onChange={setReps} />
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Weight{withSets.unit ? ` (${withSets.unit})` : ""}</span>
                  <NumberStepper ariaLabel="weight" value={weight} step={5} max={2000} decimal allowEmpty onChange={setWeight} />
                </div>
              </div>
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" className="mt-1" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                <span>
                  Keep in plan
                  <span className="block text-xs text-muted-foreground">
                    {keep ? "It stays with this day in future weeks." : "Today's workout only."}
                  </span>
                </span>
              </label>
            </>
          ) : null}
        </div>

        <div className="border-t border-border p-4">
          <Button type="button" className="w-full" onClick={() => void confirm()} disabled={busy || (!chosen && !own.trim())}>
            {busy ? "Saving…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
