"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { localDateString } from "@/lib/coach-actions/dates";
import { exerciseSummary } from "@/lib/workouts/exercise-summary";
import { sniffFileKind } from "@/lib/workouts/file-kind";
import type { ProgramDraft, ProgramExerciseDraft } from "@/lib/workouts/program-schema";
import { linkSuperset } from "@/lib/workouts/superset";

/** Upload cap after shrinking (server limit is ~3 MB; Vercel's request limit is 4.5 MB). */
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_SIDE = 1600;

const input =
  "h-9 w-full rounded-md border border-border bg-transparent px-2 text-sm text-foreground";
const num = "h-9 w-16 rounded-md border border-border bg-transparent px-1 text-center text-sm text-foreground";

/** A new blank exercise. 0 = not filled in yet (shown empty; must be set before saving). */
function emptyExercise(): ProgramExerciseDraft {
  return { name: "", sets: 0, repMin: 0, repMax: 0, restSeconds: null, increment: null, startWeight: null, weightUnit: "", notes: "", setTargets: null, supersetGroup: null };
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
  const [reason, setReason] = useState("");
  const [needsReason, setNeedsReason] = useState(Boolean(replacing));
  const fileRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<{ level: "overview" } | { level: "day"; di: number } | { level: "exercise"; di: number; ei: number }>({
    level: "overview",
  });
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
    setView({ level: "day", di });
    const gen = draftGen.current;
    toast(`Removed ${removed.name || "exercise"}`, {
      duration: 6000,
      action: {
        label: "Undo",
        onClick: () => {
          if (draftGen.current !== gen) return;
          setView({ level: "day", di });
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
        setView({ level: "overview" });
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
  const optNum = (v: string) => {
    const n = Number(v);
    return v.trim() === "" || !Number.isFinite(n) ? null : n;
  };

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
        setView({ level: "exercise", di: draft.days.indexOf(d), ei: d.exercises.indexOf(bad) });
        return;
      }
    }
    const clean: ProgramDraft = {
      ...draft,
      days: draft.days.map((d) => ({
        ...d,
        exercises: d.isRest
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
          setView({ level: "overview" });
          // Forget this read too, so it doesn't come back on the next visit.
          const id = readIdRef.current;
          readIdRef.current = null;
          if (id) void fetch(`/api/workout-program/parse?id=${encodeURIComponent(id)}`, { method: "DELETE" });
        } else if (c?.kind === "remove") removeExercise(c.di, c.ei);
      }}
    />
  );

  // ---- Review: program overview → one day → one exercise (Phase 3.11) ----
  const unitOptions = ["", "lbs", "kg"];
  const cell = "h-10 w-full rounded-md border border-border bg-transparent px-2 text-center text-base text-foreground";

  if (view.level === "exercise") {
    const day = draft.days[view.di];
    const e = day?.exercises[view.ei];
    if (!day || !e) {
      setView({ level: "overview" });
      return null;
    }
    const perSet = Boolean(e.setTargets);
    const targets = e.setTargets ?? [];
    const setTargets = (next: { reps: number; weight: number | null }[]) => patchEx(view.di, view.ei, { setTargets: next });
    const entered = targets.map((t) => t.reps).filter((r) => r > 0);
    return (
      <div className="supp-card space-y-4" style={{ margin: 16 }} data-tour="workout-program">
        <button type="button" className="text-sm text-muted-foreground" onClick={() => setView({ level: "day", di: view.di })}>
          ‹ {day.name || `Day ${view.di + 1}`}
        </button>
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Exercise</span>
          <input className={input} value={e.name} onChange={(ev) => patchEx(view.di, view.ei, { name: ev.target.value })} />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Superset with</span>
          <select
            className={input}
            aria-label="Superset with"
            value={String(partnersOf(day.exercises, view.ei)[0] ?? "")}
            onChange={(ev) => {
              const j = ev.target.value === "" ? null : Number(ev.target.value);
              patchDay(view.di, { exercises: linkSuperset(day.exercises, view.ei, j) });
            }}
          >
            <option value="">None: done on its own</option>
            {day.exercises.map((o, k) =>
              k === view.ei ? null : (
                <option key={k} value={k}>
                  {o.name || `Exercise ${k + 1}`}
                </option>
              )
            )}
          </select>
          {partnersOf(day.exercises, view.ei).length ? (
            <span className="block text-xs text-muted-foreground">
              Done back to back with{" "}
              {partnersOf(day.exercises, view.ei)
                .map((k) => day.exercises[k]?.name || `Exercise ${k + 1}`)
                .join(" and ")}
              , resting after each round.
            </span>
          ) : null}
        </label>

        <div className="flex gap-2" aria-label="How the sets are planned">
          <Button
            type="button"
            size="sm"
            variant={perSet ? "outline" : "default"}
            aria-pressed={!perSet}
            onClick={() =>
              perSet &&
              patchEx(view.di, view.ei, {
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
              patchEx(view.di, view.ei, {
                // Start from what's there: one row per set at the top of the range.
                // Blank reps (0) unless the plan already had them: nothing is made up.
                setTargets: Array.from({ length: Math.max(1, e.sets || 1) }, () => ({ reps: e.repMax || 0, weight: e.startWeight })),
              })
            }
          >
            Each set different
          </Button>
        </div>

        {perSet ? (
          <div className="space-y-2">
            <div className="grid grid-cols-[2.5rem_1fr_1fr_2rem] items-center gap-2 text-xs text-muted-foreground">
              <span>Set</span>
              <span>Reps</span>
              <span>Weight{e.weightUnit ? ` (${e.weightUnit})` : ""}</span>
              <span />
              {targets.map((t, i) => (
                <div key={i} className="contents">
                  <span className="text-sm text-foreground">{i + 1}</span>
                  <input
                    className={cell}
                    inputMode="numeric"
                    aria-label={`Set ${i + 1} reps`}
                    value={t.reps || ""}
                    onChange={(ev) => setTargets(targets.map((x, k) => (k === i ? { ...x, reps: Number(ev.target.value) || 0 } : x)))}
                  />
                  <input
                    className={cell}
                    inputMode="decimal"
                    aria-label={`Set ${i + 1} weight`}
                    placeholder="—"
                    value={t.weight ?? ""}
                    onChange={(ev) => setTargets(targets.map((x, k) => (k === i ? { ...x, weight: optNum(ev.target.value) } : x)))}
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
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Sets</span>
              <input className={cell} inputMode="numeric" value={e.sets || ""} onChange={(ev) => patchEx(view.di, view.ei, { sets: Number(ev.target.value) || 0 })} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Reps from</span>
              <input className={cell} inputMode="numeric" value={e.repMin || ""} onChange={(ev) => patchEx(view.di, view.ei, { repMin: Number(ev.target.value) || 0 })} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Reps to</span>
              <input className={cell} inputMode="numeric" value={e.repMax || ""} onChange={(ev) => patchEx(view.di, view.ei, { repMax: Number(ev.target.value) || 0 })} />
            </label>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Rest (sec)</span>
            <input className={cell} inputMode="numeric" value={e.restSeconds ?? ""} onChange={(ev) => patchEx(view.di, view.ei, { restSeconds: optNum(ev.target.value) })} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Add weight</span>
            <input className={cell} inputMode="decimal" value={e.increment ?? ""} onChange={(ev) => patchEx(view.di, view.ei, { increment: optNum(ev.target.value) })} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Unit</span>
            <select
              className={cell}
              value={e.weightUnit}
              onChange={(ev) => patchEx(view.di, view.ei, { weightUnit: ev.target.value })}
            >
              <option value="">—</option>
              <option value="lbs">lbs</option>
              <option value="kg">kg</option>
              {e.weightUnit && !unitOptions.includes(e.weightUnit) ? <option value={e.weightUnit}>{e.weightUnit}</option> : null}
            </select>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          {perSet
            ? "Add weight: added to every set once you hit each set's reps."
            : "Add weight: added once every set reaches the top of the rep range."}
        </p>
        <p className="rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm text-foreground">
          {exerciseSummary({ ...e, setTargets: e.setTargets })}
        </p>

        <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirm({ kind: "remove", di: view.di, ei: view.ei })}>
          🗑 Remove exercise
        </Button>
        {confirmDialog}
      </div>
    );
  }

  if (view.level === "day") {
    const d = draft.days[view.di];
    if (!d) {
      setView({ level: "overview" });
      return null;
    }
    return (
      <div className="supp-card space-y-3" style={{ margin: 16 }} data-tour="workout-program">
        <button type="button" className="text-sm text-muted-foreground" onClick={() => setView({ level: "overview" })}>
          ‹ All days
        </button>
        <div className="flex items-center gap-2">
          <input className={input} aria-label="Day name" value={d.name} onChange={(e) => patchDay(view.di, { name: e.target.value })} />
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input type="checkbox" checked={d.isRest} onChange={(e) => patchDay(view.di, { isRest: e.target.checked })} />
            Rest day
          </label>
        </div>
        {d.isRest ? (
          <p className="text-sm text-muted-foreground">Rest day: nothing to log.</p>
        ) : (
          <>
            {d.exercises.map((e, ei) => (
              <button
                key={ei}
                type="button"
                className="block w-full rounded-xl border border-border p-3 text-left"
                onClick={() => setView({ level: "exercise", di: view.di, ei })}
              >
                <span className="block text-sm font-semibold text-foreground">{e.name || "New exercise"} ›</span>
                <span className="block text-xs text-muted-foreground">
                  {e.setTargets || e.sets ? exerciseSummary(e) : "Not set up yet: tap to add sets and reps"}
                </span>
                {partnersOf(d.exercises, ei).length ? (
                  <span className="block text-xs text-[var(--accent)]">
                    ⛓ Superset with {partnersOf(d.exercises, ei).map((k) => d.exercises[k]?.name || `Exercise ${k + 1}`).join(", ")}
                  </span>
                ) : null}
              </button>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                patchDay(view.di, { exercises: [...d.exercises, emptyExercise()] });
                setView({ level: "exercise", di: view.di, ei: d.exercises.length });
              }}
            >
              + Add exercise
            </Button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="supp-card space-y-4" style={{ margin: 16 }} data-tour="workout-program">
      <h2 className="text-sm font-semibold tracking-wide text-foreground">REVIEW YOUR PROGRAM</h2>
      <input className={input} aria-label="Program name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />

      <div className="space-y-1">
        <p className="text-sm text-foreground">
          How many weeks? <span className="text-xs text-muted-foreground">(Coach suggests {draft.suggestedWeeks})</span>
        </p>
        <div className="flex gap-2">
          <input className={num} aria-label="Weeks" inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value)} />
          <Button type="button" size="sm" variant="outline" onClick={() => setWeeks(String(draft.suggestedWeeks))}>
            Use {draft.suggestedWeeks}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">The plan is locked for this time; changes go through the Coach.</p>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">Tap a day to see or change its exercises.</p>
        {draft.days.map((d, di) => (
          <button
            key={di}
            type="button"
            className="flex w-full items-center justify-between rounded-xl border border-border p-3 text-left"
            onClick={() => setView({ level: "day", di })}
          >
            <span className="text-sm text-foreground">
              <span className="text-muted-foreground">Day {di + 1} · </span>
              {d.name}
            </span>
            <span className="text-xs text-muted-foreground">
              {d.isRest
                ? "Rest"
                : (() => {
                    const n = d.exercises.filter((e) => e.name.trim()).length;
                    return `${n} exercise${n === 1 ? "" : "s"}`;
                  })()}{" "}
              ›
            </span>
          </button>
        ))}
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
    </div>
  );
}
