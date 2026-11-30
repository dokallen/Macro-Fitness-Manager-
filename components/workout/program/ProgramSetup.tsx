"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { NumberStepper } from "@/components/ui/number-stepper";
import { ExercisePicker } from "@/components/workout/program/ExercisePicker";
import { localDateString } from "@/lib/coach-actions/dates";
import { exerciseSummary } from "@/lib/workouts/exercise-summary";
import { sniffFileKind } from "@/lib/workouts/file-kind";
import type { ProgramDraft, ProgramExerciseDraft } from "@/lib/workouts/program-schema";
import { linkSuperset } from "@/lib/workouts/superset";
import { dayTitle, type CardioPlan } from "@/lib/workouts/cardio";

/** Upload cap after shrinking (server limit is ~3 MB; Vercel's request limit is 4.5 MB). */
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_SIDE = 1600;

const input =
  "h-9 w-full rounded-md border border-border bg-transparent px-2 text-sm text-foreground";

/** A new blank exercise. 0 = not filled in yet (shown empty; must be set before saving). */
function emptyExercise(): ProgramExerciseDraft {
  return { name: "", sets: 0, repMin: 0, repMax: 0, restSeconds: null, increment: null, startWeight: null, weightUnit: "", notes: "", setTargets: null, alternates: [], supersetGroup: null };
}

/** The other exercises of the day in the same superset (Phase 4.1). */
function partnersOf(list: readonly ProgramExerciseDraft[], i: number): number[] {
  const g = list[i]?.supersetGroup ?? null;
  if (g === null) return [];
  return list.flatMap((e, k) => (k !== i && e.supersetGroup === g ? [k] : []));
}

/** Most text the parse route accepts (pasted + extracted). */
const MAX_TEXT_CHARS = 20_000;
/** Don't even open files far bigger than any plan. */
const MAX_TEXT_FILE_BYTES = 1024 * 1024;
const MAX_DOCX_BYTES = 15 * 1024 * 1024;

/**
 * Word → plain text that keeps tables readable: each table row on one line,
 * cells separated by " | " (plans are usually Exercise | Sets | Reps | Rest).
 */
function docxHtmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const lines: string[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (child.tagName === "TABLE") {
        for (const row of Array.from(child.querySelectorAll("tr"))) {
          const cells = Array.from(row.querySelectorAll("td, th")).map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim());
          if (cells.some(Boolean)) lines.push(cells.join(" | "));
        }
        lines.push("");
      } else if (/^(P|H[1-6]|LI)$/.test(child.tagName)) {
        const t = (child.textContent ?? "").replace(/\s+/g, " ").trim();
        if (t) lines.push(child.tagName === "LI" ? `- ${t}` : t);
      } else walk(child);
    }
  };
  walk(doc.body);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Turn the chosen file into what the Coach can read, by what it really is
 * (phones often give files no extension): photos are shrunk to a JPEG ≤1600 px,
 * PDFs pass through, Word (.docx) and text files become text.
 */
async function prepareFile(file: File): Promise<{ file: string } | { text: string } | { error: string }> {
  const kind = sniffFileKind(new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.name);
  if (kind.kind === "unsupported") return { error: kind.message };
  if (kind.kind === "text") {
    if (file.size > MAX_TEXT_FILE_BYTES) return { error: "That file is too long. Paste just the workout part." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Byte-order mark tells UTF-16 (Windows "Unicode" text) from UTF-8.
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    return { text: new TextDecoder(encoding).decode(bytes).trim() };
  }
  if (kind.kind === "docx") {
    if (file.size > MAX_DOCX_BYTES) return { error: "That Word file is too big. Save it as a PDF or paste the workout part." };
    const mammoth = await import("mammoth");
    const { value: html } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    const text = docxHtmlToText(html);
    return text ? { text } : { error: "That Word file has no text we can read. Try a PDF or a screenshot." };
  }
  // Re-label with the real type (the browser's label may be wrong or empty).
  const raw = (await readFile(file)).replace(/^data:[^;,]*;/, `data:${kind.kind === "pdf" ? "application/pdf" : kind.mediaType};`);
  if (kind.kind === "pdf") return { file: raw };
  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error("image"));
    img.src = raw;
  });
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return { file: raw };
  // JPEG has no transparency: white behind, so dark text on a clear PNG stays readable.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { file: canvas.toDataURL("image/jpeg", 0.85) };
}

/** "0:42" for the reading progress line. */
function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Approximate bytes of a base64 data URL. */
const dataUrlBytes = (d: string) => Math.floor(((d.length - d.indexOf(",") - 1) * 3) / 4);

function readFile(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result ?? ""));
    r.onerror = () => rej(new Error("read"));
    r.readAsDataURL(file);
  });
}

/**
 * Set up a program (Phase 3): upload the current plan (photo, screenshot, PDF
 * or text) or have the Coach build one, review and edit it, choose how many
 * weeks to follow it, then save. Saving over a running program needs a reason.
 */
export function ProgramSetup({ onSaved, replacing }: { onSaved: () => void; replacing?: boolean }) {
  // `replacing` = a program is still running, so a reason is required.
  const [mode, setMode] = useState<"upload" | "coach">("upload");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  /** A read running in the background (Phase 4.2): when it started, for the progress line. */
  const [reading, setReading] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const readingRef = useRef<number | null>(null);
  readingRef.current = reading;
  /** The read on screen (or running), one check at a time, and reads already dealt with. */
  const readIdRef = useRef<string | null>(null);
  const checking = useRef(false);
  const handled = useRef(new Set<string>());
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [weeks, setWeeks] = useState("");
  const [weeksEditing, setWeeksEditing] = useState(false);
  /** The cardio day part getting a new option, or a new part ("day:part" or "day:new"). */
  const [cardioAdd, setCardioAdd] = useState<string | null>(null);
  const [cardioText, setCardioText] = useState("");
  const [cardioMinutes, setCardioMinutes] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [needsReason, setNeedsReason] = useState(Boolean(replacing));
  const fileRef = useRef<HTMLInputElement>(null);
  // Review (Phase 4.3): days and exercises open and close in place; names change only through the pencil.
  const [openDays, setOpenDays] = useState<Set<number>>(new Set());
  const [openEx, setOpenEx] = useState<Set<string>>(new Set());
  const [supersetOpen, setSupersetOpen] = useState<Set<string>>(new Set());
  /** The exercise whose pencil menu is open ("day:exercise"). */
  const [editMenu, setEditMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: "program" } | { kind: "day"; di: number } | null>(null);
  const [renameText, setRenameText] = useState("");
  const [picker, setPicker] = useState<
    { kind: "swap"; di: number; ei: number } | { kind: "option"; di: number; ei: number } | { kind: "add"; di: number } | null
  >(null);
  const showExercise = (di: number, ei: number) => {
    setOpenDays((o) => new Set(o).add(di));
    setOpenEx((o) => new Set(o).add(`${di}:${ei}`));
  };
  // Bumped when a plan is read or cleared, so an old Undo can't touch a new plan.
  const draftGen = useRef(0);
  const [confirm, setConfirm] = useState<{ kind: "remove"; di: number; ei: number } | { kind: "startOver" } | null>(null);

  /** Remove an exercise (after confirming), with Undo that puts it back exactly. */
  function removeExercise(di: number, ei: number) {
    const removed = draft?.days[di]?.exercises[ei];
    if (!removed) return;
    setDraft((d) =>
      d ? { ...d, days: d.days.map((x, j) => (j === di ? { ...x, exercises: x.exercises.filter((_, k) => k !== ei) } : x)) } : d
    );
    // Exercise positions shift: close the day's open exercises.
    setOpenEx((o) => new Set(Array.from(o).filter((k) => !k.startsWith(`${di}:`))));
    setSupersetOpen((o) => new Set(Array.from(o).filter((k) => !k.startsWith(`${di}:`))));
    const gen = draftGen.current;
    toast(`Removed ${removed.name || "exercise"}`, {
      duration: 6000,
      action: {
        label: "Undo",
        onClick: () => {
          if (draftGen.current !== gen) return;
          setOpenEx((o) => new Set(Array.from(o).filter((k) => !k.startsWith(`${di}:`))));
          setSupersetOpen((o) => new Set(Array.from(o).filter((k) => !k.startsWith(`${di}:`))));
          setDraft((d) =>
            d
              ? {
                  ...d,
                  days: d.days.map((x, j) =>
                    j === di ? { ...x, exercises: [...x.exercises.slice(0, ei), removed, ...x.exercises.slice(ei)] } : x
                  ),
                }
              : d
          );
        },
      },
    });
  }

  async function read() {
    if (!text.trim() && !file) {
      toast.error(mode === "upload" ? "Add a file or paste your plan." : "Describe what you want.");
      return;
    }
    setBusy(true);
    try {
      let data: string | null = null;
      let allText = text.trim();
      if (file) {
        let prepared: Awaited<ReturnType<typeof prepareFile>>;
        try {
          prepared = await prepareFile(file);
        } catch {
          toast.error("Couldn't open that file. Try a photo, PDF, Word (.docx) or text file.");
          return;
        }
        if ("error" in prepared) {
          toast.error(prepared.error);
          return;
        }
        if ("text" in prepared) allText = [prepared.text, allText].filter(Boolean).join("\n\n");
        else data = prepared.file;
        if (data && dataUrlBytes(data) > MAX_UPLOAD_BYTES) {
          toast.error("That file is over 3 MB. Try a screenshot or a smaller PDF.");
          return;
        }
      }
      if (allText.length > MAX_TEXT_CHARS) {
        toast.error("That plan is too long to read at once. Paste just the workout part.");
        return;
      }
      const res = await fetch("/api/workout-program/parse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode,
          ...(allText ? { text: allText } : {}),
          ...(data ? { file: data } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { readId?: string; error?: string };
      if (!res.ok || !body.readId) {
        toast.error(body.error ?? "Couldn't start reading that plan.");
        return;
      }
      readIdRef.current = body.readId;
      // The Coach reads in the background; the result is picked up below.
      setReading(Date.now());
    } finally {
      setBusy(false);
    }
  }

  /** Checks the background read: shows the plan when ready, the reason when it failed. */
  const checkRead = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    try {
      const res = await fetch("/api/workout-program/parse", { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        status?: "none" | "reading" | "ready" | "failed";
        mode?: "upload" | "coach";
        draft?: ProgramDraft;
        error?: string;
        startedAt?: string;
      };
      const id = body.id ?? null;
      if (body.mode) setMode(body.mode);
      if (body.status === "reading" && id) {
        readIdRef.current = id;
        setReading((r) => r ?? (body.startedAt ? new Date(body.startedAt).getTime() : Date.now()));
      } else if (body.status === "ready" && body.draft && id) {
        setReading(null);
        if (handled.current.has(id)) return;
        handled.current.add(id);
        readIdRef.current = id;
        draftGen.current += 1;
        setDraft(body.draft);
        setOpenDays(new Set());
        setOpenEx(new Set());
        setSupersetOpen(new Set());
        setEditMenu(null);
        setWeeks("");
        toast.success("Your plan is ready to review.", { id: `read-${id}` });
      } else if (body.status === "failed" && id) {
        setReading(null);
        if (handled.current.has(id)) return;
        handled.current.add(id);
        // Shown once, even if it failed while you were away; then it's cleared.
        toast.error(body.error || "Couldn't read that plan.", { id: `read-${id}` });
        void fetch(`/api/workout-program/parse?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      } else {
        if (readingRef.current !== null) toast.error("Reading stopped. Try again.");
        setReading(null);
      }
    } finally {
      checking.current = false;
    }
  }, []);

  // On opening: pick up a read that finished (or is still going) while away.
  useEffect(() => {
    void checkRead();
  }, [checkRead]);

  // While reading: check every few seconds, and right away when the screen comes back on.
  useEffect(() => {
    if (reading === null) return;
    const poll = setInterval(() => void checkRead(), 3000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkRead();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reading, checkRead]);

  function patchDay(i: number, patch: Partial<ProgramDraft["days"][number]>) {
    setDraft((d) => (d ? { ...d, days: d.days.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : d));
  }
  function patchEx(di: number, ei: number, patch: Partial<ProgramExerciseDraft>) {
    setDraft((d) =>
      d
        ? {
            ...d,
            days: d.days.map((x, j) =>
              j === di ? { ...x, exercises: x.exercises.map((e, k) => (k === ei ? { ...e, ...patch } : e)) } : x
            ),
          }
        : d
    );
  }

  async function save() {
    if (!draft) return;
    const lengthWeeks = Number(weeks);
    if (!Number.isInteger(lengthWeeks) || lengthWeeks < 1 || lengthWeeks > 52) {
      toast.error("Choose how many weeks to follow this plan (1–52).");
      return;
    }
    if (needsReason && reason.trim().length < 3) {
      toast.error("Say why you're replacing your current program.");
      return;
    }
    for (const d of draft.days) {
      if (d.isRest) continue;
      if (d.cardio) {
        // A cardio day needs at least one part with an option (Phase 4.4).
        if (!d.cardio.parts.length || d.cardio.parts.some((p) => !p.options.length)) {
          toast.error(`Add what "${dayTitle(d.name, d.focus)}" includes, e.g. 20 min core.`);
          setOpenDays((o) => new Set(o).add(draft.days.indexOf(d)));
          return;
        }
        continue;
      }
      const named = d.exercises.filter((e) => e.name.trim());
      if (!named.length) {
        toast.error(`"${d.name}" has no exercises. Add some or mark it as rest.`);
        return;
      }
      const repsOk = (r: number) => Number.isInteger(r) && r >= 1 && r <= 100;
      const weightOk = (w: number | null) => w === null || (w >= 0 && w <= 2000);
      const bad = named.find((e) =>
        e.setTargets
          ? e.setTargets.some((t) => !repsOk(t.reps) || !weightOk(t.weight))
          : e.sets < 1 || e.sets > 20 || !repsOk(e.repMin) || !repsOk(e.repMax) || e.repMax < e.repMin
      );
      if (bad) {
        toast.error(
          bad.setTargets
            ? `Check the sets of ${bad.name}: reps 1–100, weight 0–2000 or blank.`
            : `Set the sets and rep range for ${bad.name} (reps 1–100).`
        );
        showExercise(draft.days.indexOf(d), d.exercises.indexOf(bad));
        return;
      }
    }
    const clean: ProgramDraft = {
      ...draft,
      days: draft.days.map((d) => ({
        ...d,
        exercises: d.isRest || d.cardio
          ? []
          : d.exercises
              .filter((e) => e.name.trim())
              // Per-set plans: the set count and rep range come from the sets.
              .map((e) =>
                e.setTargets
                  ? {
                      ...e,
                      sets: e.setTargets.length,
                      repMin: Math.min(...e.setTargets.map((t) => t.reps)),
                      repMax: Math.max(...e.setTargets.map((t) => t.reps)),
                    }
                  : e
              ),
      })),
    };
    setBusy(true);
    try {
      const res = await fetch("/api/workout-program", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          draft: clean,
          source: mode,
          lengthWeeks,
          startDate: localDateString(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone),
          ...(needsReason ? { replaceReason: reason.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; needsReason?: boolean };
      if (res.status === 409 && body.needsReason) {
        setNeedsReason(true);
        toast.error(body.error ?? "Say why you're replacing your current program.");
        return;
      }
      if (!res.ok) {
        toast.error(body.error ?? "Couldn't save the program.");
        return;
      }
      toast.success("Program saved.");
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  if (!draft) {
    return (
      <div className="supp-card space-y-3" style={{ margin: 16 }} data-tour="workout-program">
        <h2 className="text-sm font-semibold tracking-wide text-foreground">{replacing ? "REPLACE PROGRAM" : "SET UP YOUR PROGRAM"}</h2>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant={mode === "upload" ? "default" : "outline"} onClick={() => setMode("upload")}>
            Upload my plan
          </Button>
          <Button type="button" size="sm" variant={mode === "coach" ? "default" : "outline"} onClick={() => setMode("coach")}>
            Coach builds one
          </Button>
        </div>
        {mode === "upload" ? (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.txt,.md,.csv,text/plain"
              hidden
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
              {file ? `📎 ${file.name}` : "Choose a photo, screenshot, PDF, Word or text file"}
            </Button>
            <textarea
              className="min-h-24 w-full rounded-md border border-border bg-transparent p-2 text-sm text-foreground"
              placeholder="…or paste your plan here"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </>
        ) : (
          <textarea
            className="min-h-24 w-full rounded-md border border-border bg-transparent p-2 text-sm text-foreground"
            placeholder="Your goal, days per week, session length, equipment, injuries…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {reading !== null ? (
          <div className="space-y-1 rounded-lg bg-[var(--surface2)] px-3 py-2" role="status" aria-live="polite">
            <p className="text-sm font-medium text-foreground">
              {mode === "upload" ? "Coach is reading your plan" : "Coach is building your plan"}… {fmtElapsed(now - reading)}
            </p>
            <p className="text-xs text-muted-foreground">
              Usually under a minute. You can lock your phone or leave this page: it keeps going, and your plan will be here when you come back.
            </p>
          </div>
        ) : (
          <Button type="button" disabled={busy} onClick={() => void read()}>
            {busy ? "Sending…" : mode === "upload" ? "Read my plan" : "Build my plan"}
          </Button>
        )}
      </div>
    );
  }

  const confirmDialog = (
    <ConfirmDialog
      open={confirm !== null}
      title={confirm?.kind === "startOver" ? "Start over?" : "Remove this exercise?"}
      message={
        confirm?.kind === "startOver"
          ? "This clears the plan you've reviewed, including your edits."
          : `${(confirm?.kind === "remove" && draft.days[confirm.di]?.exercises[confirm.ei]?.name) || "This exercise"} will be removed from this day. You can undo it right after.`
      }
      confirmLabel={confirm?.kind === "startOver" ? "Start over" : "Remove"}
      onCancel={() => setConfirm(null)}
      onConfirm={() => {
        const c = confirm;
        setConfirm(null);
        if (c?.kind === "startOver") {
          draftGen.current += 1;
          setDraft(null);
          setOpenDays(new Set());
          setOpenEx(new Set());
          setSupersetOpen(new Set());
          setEditMenu(null);
          // Forget this read too, so it doesn't come back on the next visit.
          const id = readIdRef.current;
          readIdRef.current = null;
          if (id) void fetch(`/api/workout-program/parse?id=${encodeURIComponent(id)}`, { method: "DELETE" });
        } else if (c?.kind === "remove") removeExercise(c.di, c.ei);
      }}
    />
  );

  // ---- Review (Phase 4.3): days and exercises as dropdowns, no typing unless you tap the pencil ----
  const unitOptions = ["", "lbs", "kg"];
  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };
  const chevron = (open: boolean) => (
    <span className="shrink-0 text-muted-foreground" aria-hidden>
      {open ? "▾" : "▸"}
    </span>
  );
  const pencil = (label: string, onClick: () => void) => (
    <button type="button" className="flex size-9 shrink-0 items-center justify-center text-[11px]" aria-label={label} onClick={onClick}>
      <span aria-hidden>✏️</span>
    </button>
  );
  const renameBox = (label: string, onDone: () => void) => (
    <div className="flex items-center gap-2">
      <input
        className={input}
        aria-label={label}
        autoFocus
        maxLength={80}
        value={renameText}
        onChange={(e) => setRenameText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone();
          if (e.key === "Escape") setRenaming(null);
        }}
      />
      <Button type="button" size="sm" onClick={onDone}>
        Done
      </Button>
    </div>
  );

  function exerciseBody(di: number, ei: number, e: ProgramExerciseDraft, day: ProgramDraft["days"][number]) {
    const perSet = Boolean(e.setTargets);
    const targets = e.setTargets ?? [];
    const setTargets = (next: { reps: number; weight: number | null }[]) => patchEx(di, ei, { setTargets: next });
    const entered = targets.map((t) => t.reps).filter((r) => r > 0);
    const partners = partnersOf(day.exercises, ei);
    return (
      <div className="space-y-4 px-3 pb-3">
        {e.alternates.length ? (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Switches week to week with</p>
            <div className="flex flex-wrap gap-2">
              {e.alternates.map((a) => (
                <span key={a} className="flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-foreground">
                  {a}
                  <button
                    type="button"
                    aria-label={`Stop switching with ${a}`}
                    className="text-muted-foreground"
                    onClick={() => patchEx(di, ei, { alternates: e.alternates.filter((x) => x !== a) })}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {/* Superset: closed unless you tap it (Phase 4.3.1). */}
        {supersetOpen.has(`${di}:${ei}`) ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Superset with</span>
              <button
                type="button"
                className="text-xs text-[var(--accent)]"
                onClick={() => setSupersetOpen((o) => toggle(o, `${di}:${ei}`))}
              >
                Done
              </button>
            </div>
            <select
              className={`${input} focus:border-[var(--accent)] focus:outline-none`}
              aria-label="Superset with"
              autoFocus
              value={String(partners[0] ?? "")}
              onChange={(ev) => {
                const j = ev.target.value === "" ? null : Number(ev.target.value);
                patchDay(di, { exercises: linkSuperset(day.exercises, ei, j) });
                setSupersetOpen((o) => toggle(o, `${di}:${ei}`));
              }}
            >
              <option value="">None: done on its own</option>
              {day.exercises.map((o, k) =>
                k === ei ? null : (
                  <option key={k} value={k}>
                    {o.name || `Exercise ${k + 1}`}
                  </option>
                )
              )}
            </select>
          </div>
        ) : (
          <button
            type="button"
            className="block text-left text-sm text-[var(--accent)]"
            aria-expanded={false}
            onClick={() => setSupersetOpen((o) => toggle(o, `${di}:${ei}`))}
          >
            {partners.length
              ? `⛓ Superset with ${partners.map((k) => day.exercises[k]?.name || `Exercise ${k + 1}`).join(" and ")} · Change`
              : "⛓ Make it a superset"}
          </button>
        )}

        <div className="flex gap-2" aria-label="How the sets are planned">
          <Button
            type="button"
            size="sm"
            variant={perSet ? "outline" : "default"}
            aria-pressed={!perSet}
            onClick={() =>
              perSet &&
              patchEx(di, ei, {
                setTargets: null,
                // Keep what was entered: the number of sets and the rep range.
                sets: targets.length,
                repMin: entered.length ? Math.min(...entered) : 0,
                repMax: entered.length ? Math.max(...entered) : 0,
              })
            }
          >
            Same every set
          </Button>
          <Button
            type="button"
            size="sm"
            variant={perSet ? "default" : "outline"}
            aria-pressed={perSet}
            onClick={() =>
              !perSet &&
              patchEx(di, ei, {
                // One row per set at the top of the range; blank reps (0) unless the plan had them.
                setTargets: Array.from({ length: Math.max(1, e.sets || 1) }, () => ({ reps: e.repMax || 0, weight: e.startWeight })),
              })
            }
          >
            Each set different
          </Button>
        </div>

        {perSet ? (
          <div className="space-y-2">
            <div className="grid grid-cols-[1.5rem_1fr_1fr_1.5rem] items-center gap-2 text-xs text-muted-foreground">
              <span>Set</span>
              <span>Reps</span>
              <span>Weight{e.weightUnit ? ` (${e.weightUnit})` : ""}</span>
              <span />
              {targets.map((t, i) => (
                <div key={i} className="contents">
                  <span className="text-sm text-foreground">{i + 1}</span>
                  <NumberStepper
                    ariaLabel={`set ${i + 1} reps`}
                    value={t.reps || null}
                    min={1}
                    max={100}
                    allowEmpty
                    onChange={(v) => setTargets(targets.map((x, k) => (k === i ? { ...x, reps: v ?? 0 } : x)))}
                  />
                  <NumberStepper
                    ariaLabel={`set ${i + 1} weight`}
                    value={t.weight}
                    step={5}
                    max={2000}
                    decimal
                    allowEmpty
                    onChange={(v) => setTargets(targets.map((x, k) => (k === i ? { ...x, weight: v } : x)))}
                  />
                  <button
                    type="button"
                    aria-label={`Remove set ${i + 1}`}
                    disabled={targets.length <= 1}
                    className="text-muted-foreground disabled:opacity-30"
                    onClick={() => setTargets(targets.filter((_, k) => k !== i))}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={targets.length >= 20}
              onClick={() => setTargets([...targets, { ...(targets.at(-1) ?? { reps: 0, weight: null }) }])}
            >
              + Add set
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Sets</span>
              <NumberStepper ariaLabel="sets" value={e.sets || null} min={1} max={20} allowEmpty onChange={(v) => patchEx(di, ei, { sets: v ?? 0 })} />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Reps from</span>
              <NumberStepper ariaLabel="reps from" value={e.repMin || null} min={1} max={100} allowEmpty onChange={(v) => patchEx(di, ei, { repMin: v ?? 0 })} />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Reps to</span>
              <NumberStepper ariaLabel="reps to" value={e.repMax || null} min={1} max={100} allowEmpty onChange={(v) => patchEx(di, ei, { repMax: v ?? 0 })} />
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">Rest (sec)</span>
            <NumberStepper ariaLabel="rest seconds" value={e.restSeconds} step={15} max={1800} allowEmpty onChange={(v) => patchEx(di, ei, { restSeconds: v })} />
          </div>
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">Add weight</span>
            <NumberStepper ariaLabel="weight to add" value={e.increment} step={2.5} min={0} max={100} decimal allowEmpty onChange={(v) => patchEx(di, ei, { increment: v || null })} />
          </div>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Unit</span>
            <select className={`${input} h-10 focus:border-[var(--accent)] focus:outline-none`} value={e.weightUnit} onChange={(ev) => patchEx(di, ei, { weightUnit: ev.target.value })}>
              <option value="">—</option>
              <option value="lbs">lbs</option>
              <option value="kg">kg</option>
              {e.weightUnit && !unitOptions.includes(e.weightUnit) ? <option value={e.weightUnit}>{e.weightUnit}</option> : null}
            </select>
          </label>
        </div>
        {e.notes ? <p className="text-xs text-muted-foreground">Note: {e.notes}</p> : null}
      </div>
    );
  }

  /** A cardio day's parts (e.g. Core, Cardio) and their options, as removable chips (Phase 4.4). */
  function cardioEditor(di: number, plan: CardioPlan) {
    const setParts = (parts: CardioPlan["parts"]) => patchDay(di, { cardio: { parts } as CardioPlan });
    const addBox = (key: string, label: string, withMinutes: boolean, onAdd: (text: string, minutes: number | null) => void) =>
      cardioAdd === key ? (
        <div className="space-y-2 rounded-xl border border-border p-2">
          <input
            className={input}
            aria-label={label}
            autoFocus
            maxLength={withMinutes ? 80 : 60}
            placeholder={withMinutes ? "e.g. 45 min HIIT" : "e.g. Core"}
            value={cardioText}
            onChange={(e) => setCardioText(e.target.value)}
          />
          {withMinutes ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Minutes</span>
              <div className="w-36">
                <NumberStepper ariaLabel="minutes" value={cardioMinutes} step={5} min={1} max={600} allowEmpty onChange={setCardioMinutes} />
              </div>
            </div>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!cardioText.trim()}
              onClick={() => {
                onAdd(cardioText.trim(), cardioMinutes);
                setCardioAdd(null);
              }}
            >
              Add
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCardioAdd(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null;
    const open = (key: string) => {
      setCardioText("");
      setCardioMinutes(null);
      setCardioAdd(key);
    };
    return (
      <div className="space-y-3">
        {!plan.parts.length ? <p className="text-sm text-muted-foreground">Add what this day includes, e.g. Core, then Cardio.</p> : null}
        {plan.parts.map((p, pi) => (
          <div key={`${p.name}-${pi}`} className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{p.name}</span>
              <button
                type="button"
                className="ml-auto text-xs text-muted-foreground"
                aria-label={`Remove ${p.name}`}
                onClick={() => setParts(plan.parts.filter((_, k) => k !== pi))}
              >
                ✕
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {p.options.map((o, oi) => (
                <span key={`${o.label}-${oi}`} className="flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-foreground">
                  {o.label}
                  <button
                    type="button"
                    aria-label={`Remove option ${o.label}`}
                    className="text-muted-foreground"
                    onClick={() =>
                      setParts(plan.parts.map((x, k) => (k === pi ? { ...x, options: x.options.filter((_, j) => j !== oi) } : x)))
                    }
                  >
                    ✕
                  </button>
                </span>
              ))}
              {cardioAdd !== `${di}:${pi}` && p.options.length < 6 ? (
                <button type="button" className="rounded-full border border-dashed border-border px-3 py-1 text-xs text-[var(--accent)]" onClick={() => open(`${di}:${pi}`)}>
                  + Add option
                </button>
              ) : null}
            </div>
            {addBox(`${di}:${pi}`, `New option for ${p.name}`, true, (label, minutes) =>
              setParts(plan.parts.map((x, k) => (k === pi ? { ...x, options: [...x.options, { label, minutes }] } : x)))
            )}
          </div>
        ))}
        {cardioAdd !== `${di}:new` && plan.parts.length < 6 ? (
          <Button type="button" size="sm" variant="outline" onClick={() => open(`${di}:new`)}>
            + Add part
          </Button>
        ) : null}
        {addBox(`${di}:new`, "New part name", false, (name) => setParts([...plan.parts, { name, options: [] }]))}
      </div>
    );
  }

  const pickerFor = (() => {
    if (!picker) return null;
    const day = draft.days[picker.di];
    if (!day) return null;
    const names = day.exercises.map((x) => x.name).filter(Boolean);
    if (picker.kind === "add") {
      return (
        <ExercisePicker
          open
          title={`Add to ${day.name || `Day ${picker.di + 1}`}`}
          purpose="add"
          anchor={day.name || `Day ${picker.di + 1}`}
          focus={day.focus || undefined}
          dayExercises={names}
          confirmLabel="Add exercise"
          onCancel={() => setPicker(null)}
          onPick={(x) => {
            const ei = day.exercises.length;
            patchDay(picker.di, { exercises: [...day.exercises, { ...emptyExercise(), name: x.name, weightUnit: day.exercises[0]?.weightUnit ?? "" }] });
            setPicker(null);
            showExercise(picker.di, ei);
            return true;
          }}
        />
      );
    }
    const e = day.exercises[picker.ei];
    if (!e) return null;
    return (
      <ExercisePicker
        open
        title={picker.kind === "swap" ? `Change ${e.name}` : `Switch ${e.name} weekly with…`}
        subtitle={picker.kind === "swap" ? "Sets, reps and weights stay as they are." : "Each week you pick which one you do."}
        purpose="swap"
        anchor={e.name}
        dayExercises={picker.kind === "swap" ? names.filter((n) => n !== e.name) : [...names, ...e.alternates]}
        confirmLabel={picker.kind === "swap" ? "Use this exercise" : "Switch weekly"}
        onCancel={() => setPicker(null)}
        onPick={(x) => {
          if (picker.kind === "swap") patchEx(picker.di, picker.ei, { name: x.name, alternates: e.alternates.filter((a) => a !== x.name) });
          else if (x.name !== e.name && !e.alternates.includes(x.name)) patchEx(picker.di, picker.ei, { alternates: [...e.alternates, x.name].slice(0, 4) });
          setPicker(null);
          return true;
        }}
      />
    );
  })();

  return (
    <div className="supp-card space-y-4" style={{ margin: 16 }} data-tour="workout-program">
      <h2 className="text-sm font-semibold tracking-wide text-foreground">REVIEW YOUR PROGRAM</h2>
      {renaming?.kind === "program" ? (
        renameBox("Program name", () => {
          if (renameText.trim()) setDraft({ ...draft, name: renameText.trim() });
          setRenaming(null);
        })
      ) : (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-base font-semibold text-foreground">{draft.name}</p>
          {pencil("Rename program", () => {
            setRenameText(draft.name);
            setRenaming({ kind: "program" });
          })}
        </div>
      )}

      {weeks !== "" && !weeksEditing ? (
        // Set: shown as text; the pencil changes it (Phase 4.4).
        <div className="flex items-center gap-1">
          <span className="text-base font-semibold text-foreground">
            {weeks} week{weeks === "1" ? "" : "s"}
          </span>
          {pencil("Change how many weeks", () => setWeeksEditing(true))}
          <span className="ml-auto text-xs text-muted-foreground">
            {Number(weeks) === draft.suggestedWeeks ? "From your plan" : "Your choice"} · locked once saved
          </span>
        </div>
      ) : (
        <div className="space-y-1">
          <p className="text-sm text-foreground">
            How many weeks? <span className="text-xs text-muted-foreground">(Coach suggests {draft.suggestedWeeks})</span>
          </p>
          <div className="flex items-center gap-2">
            <div className="w-36">
              <NumberStepper ariaLabel="weeks" value={weeks === "" ? null : Number(weeks)} min={1} max={52} allowEmpty onChange={(v) => setWeeks(v === null ? "" : String(v))} />
            </div>
            {weeks !== "" ? (
              <Button type="button" size="sm" onClick={() => setWeeksEditing(false)}>
                Done
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setWeeks(String(draft.suggestedWeeks));
                  setWeeksEditing(false);
                }}
              >
                Use {draft.suggestedWeeks}
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">Tap a day to open it, and an exercise to see its sets.</p>
        {draft.days.map((d, di) => {
          const open = openDays.has(di);
          const n = d.exercises.filter((e) => e.name.trim()).length;
          return (
            <div key={di} className="rounded-2xl border border-border">
              <button type="button" className="flex w-full items-center gap-2 p-3 text-left" aria-expanded={open} onClick={() => {
                setOpenDays((o) => toggle(o, di));
                if (editMenu?.startsWith(`${di}:`)) setEditMenu(null);
              }}>
                <span className="w-12 shrink-0 text-xs text-muted-foreground">Day {di + 1}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{dayTitle(d.name, d.focus)}</span>
                <span className="text-xs text-muted-foreground">{d.isRest ? "Rest" : d.cardio ? "Cardio" : `${n} exercise${n === 1 ? "" : "s"}`}</span>
                {chevron(open)}
              </button>
              {open ? (
                <div className="space-y-2 px-3 pb-3">
                  {renaming?.kind === "day" && renaming.di === di ? (
                    renameBox("Day name", () => {
                      if (renameText.trim()) patchDay(di, { name: renameText.trim() });
                      setRenaming(null);
                    })
                  ) : (
                    <div className="flex items-center gap-1">
                      <span className="min-w-0 truncate text-lg font-semibold text-foreground">{dayTitle(d.name, d.focus)}</span>
                      {pencil("Rename day", () => {
                        setRenameText(dayTitle(d.name, d.focus));
                        setRenaming({ kind: "day", di });
                      })}
                    </div>
                  )}
                  <div className="flex overflow-hidden rounded-lg border border-border" role="radiogroup" aria-label="Day type">
                    {(["strength", "cardio", "rest"] as const).map((t) => {
                      const on = t === (d.isRest ? "rest" : d.cardio ? "cardio" : "strength");
                      return (
                        <button
                          key={t}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={`flex-1 py-2 text-sm ${on ? "bg-[var(--accent)] text-white" : "text-muted-foreground"}`}
                          onClick={() =>
                            patchDay(
                              di,
                              t === "rest"
                                ? { isRest: true }
                                : t === "cardio"
                                  ? { isRest: false, cardio: d.cardio ?? ({ parts: [] } as unknown as CardioPlan) }
                                  : { isRest: false, cardio: null }
                            )
                          }
                        >
                          {t === "strength" ? "Strength" : t === "cardio" ? "Cardio" : "Rest"}
                        </button>
                      );
                    })}
                  </div>
                  {d.isRest ? (
                    <p className="text-sm text-muted-foreground">Rest day: nothing to log.</p>
                  ) : d.cardio ? (
                    cardioEditor(di, d.cardio)
                  ) : (
                    <>
                      {d.exercises.map((e, ei) => {
                        const key = `${di}:${ei}`;
                        const exOpen = openEx.has(key);
                        const partners = partnersOf(d.exercises, ei);
                        return (
                          <div key={key} className="rounded-xl border border-border">
                            <div className="relative">
                              {/* The whole row opens and closes the exercise; the pencil sits on top of it, right after the name. */}
                              <button
                                type="button"
                                className="absolute inset-0 rounded-xl"
                                aria-expanded={exOpen}
                                aria-label={`${e.name || "New exercise"}: ${exOpen ? "hide" : "show"} sets`}
                                onClick={() => {
                                  setOpenEx((o) => toggle(o, key));
                                  if (editMenu === key) setEditMenu(null);
                                }}
                              />
                              <div className="pointer-events-none relative flex items-start gap-2 p-3">
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1">
                                    <span className="min-w-0 truncate text-sm font-semibold text-foreground">{e.name || "New exercise"}</span>
                                    {/* The pencil shows only on the open exercise (Phase 4.3.3). */}
                                    {exOpen ? (
                                      <button
                                        type="button"
                                        className="pointer-events-auto -my-2 flex size-9 shrink-0 items-center justify-center"
                                        aria-label={`Edit ${e.name || "exercise"}`}
                                        aria-haspopup="menu"
                                        aria-expanded={editMenu === key}
                                        onClick={() => setEditMenu(editMenu === key ? null : key)}
                                      >
                                        <span aria-hidden className="text-[11px]">✏️</span>
                                      </button>
                                    ) : null}
                                  </span>
                                  <span className="block truncate text-xs text-muted-foreground">
                                    {partners.length ? (
                                      <>
                                        <span aria-hidden title="In a superset">⛓ </span>
                                        <span className="sr-only">In a superset. </span>
                                      </>
                                    ) : null}
                                    {e.alternates.length ? (
                                      <>
                                        <span aria-hidden title="Switches weekly">↔ </span>
                                        <span className="sr-only">Switches weekly. </span>
                                      </>
                                    ) : null}
                                    {e.setTargets || e.sets ? exerciseSummary(e) : "Not set up yet: tap to add sets and reps"}
                                  </span>
                                </span>
                                {chevron(exOpen)}
                              </div>
                              {editMenu === key ? (
                                // Tapping anywhere else closes the menu.
                                <div className="fixed inset-0 z-[15]" aria-hidden onClick={() => setEditMenu(null)} />
                              ) : null}
                              {editMenu === key ? (
                                <div
                                  role="menu"
                                  aria-label={`Edit ${e.name || "exercise"}`}
                                  className="absolute left-3 top-11 z-20 w-60 overflow-hidden rounded-xl border border-border bg-[var(--surface2)] shadow-xl"
                                  onKeyDown={(ev) => {
                                    if (ev.key === "Escape") setEditMenu(null);
                                  }}
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    autoFocus
                                    className="block w-full px-4 py-3 text-left text-sm text-foreground"
                                    onClick={() => {
                                      setEditMenu(null);
                                      setPicker({ kind: "swap", di, ei });
                                    }}
                                  >
                                    Change exercise
                                  </button>
                                  {e.alternates.length < 4 ? (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="block w-full border-t border-border px-4 py-3 text-left text-sm text-foreground"
                                      onClick={() => {
                                        setEditMenu(null);
                                        setPicker({ kind: "option", di, ei });
                                      }}
                                    >
                                      Switch weekly with…
                                      <span className="block text-xs text-muted-foreground">e.g. dumbbell one week, barbell the next</span>
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="block w-full border-t border-border px-4 py-3 text-left text-sm text-destructive"
                                    onClick={() => {
                                      setEditMenu(null);
                                      setConfirm({ kind: "remove", di, ei });
                                    }}
                                  >
                                    Remove
                                  </button>
                                </div>
                              ) : null}
                            </div>
                            {exOpen ? exerciseBody(di, ei, e, d) : null}
                          </div>
                        );
                      })}
                      <Button type="button" size="sm" variant="outline" onClick={() => setPicker({ kind: "add", di })}>
                        + Add exercise
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {draft.progressionNote ? <p className="text-xs text-muted-foreground">{draft.progressionNote}</p> : null}

      {needsReason ? (
        <input
          className={input}
          aria-label="Reason for replacing your current program"
          placeholder="Why replace your current program early?"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      ) : null}

      <div className="flex gap-2">
        <Button type="button" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save program"}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirm({ kind: "startOver" })}>
          Start over
        </Button>
      </div>
      {confirmDialog}
      {pickerFor}
    </div>
  );
}
