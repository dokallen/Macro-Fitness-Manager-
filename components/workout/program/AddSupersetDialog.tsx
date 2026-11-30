"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { knownExercise, suggestExercises } from "@/lib/workouts/exercise-search";

export type NewSuperset = { name: string; sets: number; reps: number; weight: number | null; keepInPlan: boolean };

const field = "h-10 w-full rounded-md border border-border bg-transparent px-2 text-base text-foreground";

/**
 * "+ Add superset" (Phase 4.1): pick an exercise to do back to back with
 * `anchorName`. Suggestions come from the user's exercises and a public-domain
 * exercise list; a name not on either is standardized by the Coach on Add.
 */
export function AddSupersetDialog({
  open,
  anchorName,
  unit,
  myExercises,
  onCancel,
  onAdd,
}: {
  open: boolean;
  anchorName: string;
  unit: string;
  myExercises: readonly string[];
  onCancel: () => void;
  onAdd: (x: NewSuperset) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [sets, setSets] = useState("");
  const [reps, setReps] = useState("");
  const [weight, setWeight] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState<string[]>([]);
  const [showList, setShowList] = useState(false);
  const [active, setActive] = useState(-1);
  const nameRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    setName("");
    setSets("");
    setReps("");
    setWeight("");
    setKeep(true);
    setShowList(false);
    const opener = document.activeElement as HTMLElement | null;
    nameRef.current?.focus();
    // The exercise list loads only when the box opens.
    void import("@/lib/workouts/exercise-library.json").then((m) => setLibrary(m.default as string[]));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancelRef.current();
      // Keep Tab inside the box.
      if (e.key === "Tab" && boxRef.current) {
        const items = Array.from(
          boxRef.current.querySelectorAll<HTMLElement>("input, button:not([disabled])")
        ).filter((el) => el.tabIndex !== -1);
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [open]);

  const allNames = useMemo(() => [...myExercises, ...library], [myExercises, library]);
  const suggestions = useMemo(() => suggestExercises(name, allNames), [name, allNames]);
  const listOpen = showList && suggestions.length > 0;

  if (!open) return null;

  async function add() {
    const typed = name.trim();
    const s = Number(sets);
    const r = Number(reps);
    const w = weight.trim() === "" ? null : Number(weight);
    if (!typed) return void toast.error("Type the exercise.");
    if (!Number.isInteger(s) || s < 1 || s > 20) return void toast.error("Sets: 1–20.");
    if (!Number.isInteger(r) || r < 1 || r > 100) return void toast.error("Reps: 1–100.");
    if (w !== null && (!Number.isFinite(w) || w < 0 || w > 2000)) return void toast.error("Weight: 0–2000, or leave it blank.");
    setBusy(true);
    try {
      let finalName = knownExercise(typed, allNames);
      if (!finalName) {
        // Not on any list: the Coach standardizes it (falls back to what was typed).
        const res = await fetch("/api/exercise-name", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: typed }),
        });
        const body = (await res.json().catch(() => ({}))) as { name?: string };
        finalName = body.name?.trim() || typed;
        if (finalName !== typed) toast(`Added as "${finalName}".`);
      }
      await onAdd({ name: finalName, sets: s, reps: r, weight: w, keepInPlan: keep });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-superset-title"
      className="fixed inset-0 z-[400] flex items-end justify-center bg-black/70 p-4 sm:items-center"
      onClick={onCancel}
    >
      <div
        ref={boxRef}
        className="w-full max-w-sm space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h2 id="add-superset-title" className="text-base font-semibold text-[var(--text)]">
            Add superset
          </h2>
          <p className="text-sm text-[var(--text2)]">
            Paired with {anchorName}. You go back and forth between them and rest after each round.
          </p>
        </div>

        <label className="relative block space-y-1">
          <span className="text-xs text-muted-foreground">Exercise</span>
          <input
            ref={nameRef}
            className={field}
            value={name}
            placeholder="Start typing, e.g. lunges"
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={listOpen}
            aria-controls={listOpen ? "superset-suggestions" : undefined}
            aria-activedescendant={listOpen && active >= 0 ? `superset-option-${active}` : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setShowList(true);
              setActive(-1);
            }}
            onFocus={() => setShowList(true)}
            onKeyDown={(e) => {
              if (!listOpen) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActive((a) => (a + step + suggestions.length) % suggestions.length);
              } else if (e.key === "Enter" && active >= 0) {
                e.preventDefault();
                setName(suggestions[active]!);
                setShowList(false);
              }
            }}
          />
          {listOpen ? (
            <ul
              id="superset-suggestions"
              role="listbox"
              aria-label="Exercise suggestions"
              className="absolute inset-x-0 top-full z-10 mt-1 max-h-48 overflow-y-auto rounded-md border border-border bg-[var(--surface2)] shadow-lg"
            >
              {suggestions.map((s, i) => (
                <li
                  key={s}
                  id={`superset-option-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`cursor-pointer px-3 py-2 text-sm text-foreground ${i === active ? "bg-[var(--surface)]" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setName(s);
                    setShowList(false);
                  }}
                >
                  {s}
                </li>
              ))}
            </ul>
          ) : null}
        </label>

        <div className="grid grid-cols-3 gap-2" onFocus={() => setShowList(false)}>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Sets</span>
            <input className={field} inputMode="numeric" value={sets} onChange={(e) => setSets(e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Reps</span>
            <input className={field} inputMode="numeric" value={reps} onChange={(e) => setReps(e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Weight{unit ? ` (${unit})` : ""}</span>
            <input className={field} inputMode="decimal" placeholder="Optional" value={weight} onChange={(e) => setWeight(e.target.value)} />
          </label>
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

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void add()} disabled={busy}>
            {busy ? "Adding…" : "Add superset"}
          </Button>
        </div>
      </div>
    </div>
  );
}
