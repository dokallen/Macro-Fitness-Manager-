"use client";

import { useState, type ReactNode } from "react";

import { ProgramWorkout } from "@/components/workout/program/ProgramWorkout";

/** Workout page tabs (Phase 3): the program view, and the classic free log. */
export function WorkoutModes({ classic }: { classic: ReactNode }) {
  const [mode, setMode] = useState<"program" | "classic">("program");
  const tab = (m: "program" | "classic", label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      className={`flex-1 rounded-md px-3 py-2 text-sm ${mode === m ? "bg-[var(--accent)] text-white" : "text-muted-foreground"}`}
      onClick={() => setMode(m)}
    >
      {label}
    </button>
  );
  return (
    <div>
      <div role="tablist" data-tour="workout-tabs" className="mx-4 mt-3 flex gap-1 rounded-lg border border-border p-1">
        {tab("program", "My program")}
        {tab("classic", "Free log")}
      </div>
      {/* Both stay mounted so neither loses its in-progress session on a tab switch. */}
      <div hidden={mode !== "program"}>
        <ProgramWorkout />
      </div>
      <div hidden={mode !== "classic"}>{classic}</div>
    </div>
  );
}
