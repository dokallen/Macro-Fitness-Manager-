"use client";

import { useEffect, useRef, useState } from "react";

/** Rest timer between sets. Starts when a set is logged; length from the plan. */
export function RestTimer({ startSignal, seconds }: { startSignal: number; seconds: number | null }) {
  const [left, setLeft] = useState<number | null>(null);
  const [length, setLength] = useState<number | null>(seconds);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Show the latest exercise's rest length; keep the user's pick when it has none.
  useEffect(() => {
    if (seconds) setLength(seconds);
  }, [seconds]);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setLeft(null);
  };

  const start = (s: number) => {
    stop();
    setLeft(s);
    timer.current = setInterval(() => {
      setLeft((v) => {
        if (v === null) return null;
        if (v <= 1) {
          if (timer.current) clearInterval(timer.current);
          timer.current = null;
          try {
            navigator.vibrate?.([200, 100, 200]);
          } catch {
            /* not supported */
          }
          return 0;
        }
        return v - 1;
      });
    }, 1000);
  };

  useEffect(() => {
    // Use this exercise's rest length (same render as the signal); else the one picked.
    const s = seconds ?? length;
    if (startSignal > 0 && s) start(s);
    // Restart only when a new set is logged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal]);

  useEffect(() => () => stop(), []);

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  return (
    <div data-tour="rest-timer" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm" role="timer" aria-live="polite">
      <span className="text-muted-foreground">Rest</span>
      <span className={`font-mono text-lg ${left === 0 ? "text-[var(--accent)]" : "text-foreground"}`}>
        {left === null ? (length ? fmt(length) : "—") : left === 0 ? "Go!" : fmt(left)}
      </span>
      <select
        aria-label="Rest length"
        className="ml-auto h-8 rounded-md border border-border bg-transparent px-1 text-xs text-foreground"
        value={length ?? ""}
        onChange={(e) => setLength(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Set rest</option>
        {[30, 45, 60, 90, 120, 150, 180, 240, 300].map((s) => (
          <option key={s} value={s}>
            {fmt(s)}
          </option>
        ))}
      </select>
      {left !== null && left > 0 ? (
        <button type="button" className="text-xs underline" onClick={stop}>
          Skip
        </button>
      ) : (
        <button type="button" className="text-xs underline" disabled={!length} onClick={() => length && start(length)}>
          Start
        </button>
      )}
    </div>
  );
}
