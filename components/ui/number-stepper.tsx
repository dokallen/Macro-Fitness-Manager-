"use client";

import { useState } from "react";

/**
 * A number with − and + buttons, and the number pad when tapped (Phase 4.3).
 * `null` = blank (only when `allowEmpty`). While typing, the text is kept as
 * typed (so "22." can become "22.5"); the number is sent up when it parses.
 */
export function NumberStepper({
  value,
  onChange,
  step = 1,
  min = 0,
  max = 9999,
  decimal = false,
  allowEmpty = false,
  placeholder,
  ariaLabel,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  step?: number;
  min?: number;
  max?: number;
  decimal?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
  ariaLabel: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v * 100) / 100));
  const btn = "flex h-10 w-9 shrink-0 items-center justify-center text-lg text-[var(--accent)] disabled:opacity-30";
  return (
    <div className="flex h-10 min-w-0 items-center rounded-md border border-border">
      <button
        type="button"
        className={btn}
        aria-label={`Less ${ariaLabel}`}
        disabled={value === null || value <= min}
        onClick={() => value !== null && onChange(clamp(value - step))}
      >
        −
      </button>
      <input
        className="h-full w-full min-w-0 bg-transparent text-center text-base text-foreground placeholder:text-muted-foreground"
        inputMode={decimal ? "decimal" : "numeric"}
        aria-label={ariaLabel}
        placeholder={placeholder ?? (allowEmpty ? "—" : "")}
        value={text ?? (value ?? "")}
        onFocus={() => setText(value === null ? "" : String(value))}
        onBlur={() => setText(null)}
        onChange={(e) => {
          const t = e.target.value.replace(",", ".");
          if (!(decimal ? /^\d*\.?\d*$/ : /^\d*$/).test(t)) return;
          setText(t);
          if (t === "") return onChange(allowEmpty ? null : min);
          const n = Number(t);
          if (Number.isFinite(n) && t !== ".") onChange(Math.min(max, Math.max(0, n)));
        }}
      />
      <button
        type="button"
        className={btn}
        aria-label={`More ${ariaLabel}`}
        disabled={value !== null && value >= max}
        onClick={() => {
          setText(null);
          onChange(clamp(value === null ? Math.max(min, step) : value + step));
        }}
      >
        +
      </button>
    </div>
  );
}
