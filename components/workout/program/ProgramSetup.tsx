"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { localDateString } from "@/lib/coach-actions/dates";
import { sniffFileKind } from "@/lib/workouts/file-kind";
import type { ProgramDraft, ProgramExerciseDraft } from "@/lib/workouts/program-schema";

/** Upload cap after shrinking (server limit is ~3 MB; Vercel's request limit is 4.5 MB). */
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_SIDE = 1600;

const input =
  "h-9 w-full rounded-md border border-border bg-transparent px-2 text-sm text-foreground";
const num = "h-9 w-16 rounded-md border border-border bg-transparent px-1 text-center text-sm text-foreground";

/** A new blank exercise. 0 = not filled in yet (shown empty; must be set before saving). */
function emptyExercise(): ProgramExerciseDraft {
  return { name: "", sets: 0, repMin: 0, repMax: 0, restSeconds: null, increment: null, startWeight: null, weightUnit: "", notes: "" };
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
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [weeks, setWeeks] = useState("");
  const [reason, setReason] = useState("");
  const [needsReason, setNeedsReason] = useState(Boolean(replacing));
  const fileRef = useRef<HTMLInputElement>(null);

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
      const body = (await res.json().catch(() => ({}))) as { draft?: ProgramDraft; error?: string };
      if (!res.ok || !body.draft) {
        toast.error(body.error ?? "Couldn't read that plan.");
        return;
      }
      setDraft(body.draft);
      setWeeks("");
    } finally {
      setBusy(false);
    }
  }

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
  const optNum = (v: string) => (v.trim() === "" ? null : Number(v));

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
      const bad = named.find((e) => e.sets < 1 || e.repMin < 1 || e.repMax < e.repMin);
      if (bad) {
        toast.error(`Set the sets and rep range for ${bad.name}.`);
        return;
      }
    }
    const clean: ProgramDraft = {
      ...draft,
      days: draft.days.map((d) => ({ ...d, exercises: d.isRest ? [] : d.exercises.filter((e) => e.name.trim()) })),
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
        <Button type="button" disabled={busy} onClick={() => void read()}>
          {busy ? "Reading…" : mode === "upload" ? "Read my plan" : "Build my plan"}
        </Button>
      </div>
    );
  }

  return (
    <div className="supp-card space-y-3" style={{ margin: 16 }} data-tour="workout-program">
      <h2 className="text-sm font-semibold tracking-wide text-foreground">REVIEW YOUR PROGRAM</h2>
      <input className={input} aria-label="Program name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      {draft.progressionNote ? <p className="text-xs text-muted-foreground">{draft.progressionNote}</p> : null}

      {draft.days.map((d, di) => (
        <div key={di} className="space-y-2 rounded-lg border border-border p-2">
          <div className="flex items-center gap-2">
            <input className={input} aria-label={`Day ${di + 1} name`} value={d.name} onChange={(e) => patchDay(di, { name: e.target.value })} />
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              <input type="checkbox" checked={d.isRest} onChange={(e) => patchDay(di, { isRest: e.target.checked })} />
              Rest
            </label>
          </div>
          {!d.isRest ? (
            <>
              <p className="text-[11px] text-muted-foreground">Sets · rep range · rest (sec) · add when all sets hit the top · unit</p>
              {d.exercises.map((e, ei) => (
                <div key={ei} className="space-y-1 border-t border-border pt-2">
                  <div className="flex gap-2">
                    <input className={input} aria-label="Exercise" value={e.name} onChange={(ev) => patchEx(di, ei, { name: ev.target.value })} />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${e.name}`}
                      onClick={() => patchDay(di, { exercises: d.exercises.filter((_, k) => k !== ei) })}
                    >
                      ✕
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    <input className={num} aria-label="Sets" inputMode="numeric" value={e.sets || ""} onChange={(ev) => patchEx(di, ei, { sets: Number(ev.target.value) || 0 })} />
                    ×
                    <input className={num} aria-label="Rep min" inputMode="numeric" value={e.repMin || ""} onChange={(ev) => patchEx(di, ei, { repMin: Number(ev.target.value) || 0 })} />
                    –
                    <input className={num} aria-label="Rep max" inputMode="numeric" value={e.repMax || ""} onChange={(ev) => patchEx(di, ei, { repMax: Number(ev.target.value) || 0 })} />
                    <input className={num} aria-label="Rest seconds" inputMode="numeric" placeholder="rest" value={e.restSeconds ?? ""} onChange={(ev) => patchEx(di, ei, { restSeconds: optNum(ev.target.value) })} />
                    <input className={num} aria-label="Increment" inputMode="decimal" placeholder="+wt" value={e.increment ?? ""} onChange={(ev) => patchEx(di, ei, { increment: optNum(ev.target.value) })} />
                    <input className={num} aria-label="Weight unit" placeholder="unit" value={e.weightUnit} onChange={(ev) => patchEx(di, ei, { weightUnit: ev.target.value })} />
                  </div>
                </div>
              ))}
              <Button type="button" size="sm" variant="outline" onClick={() => patchDay(di, { exercises: [...d.exercises, emptyExercise()] })}>
                + Add exercise
              </Button>
            </>
          ) : null}
        </div>
      ))}

      <div className="space-y-1">
        <label className="text-sm text-foreground">
          How many weeks will you follow this plan?{" "}
          <span className="text-xs text-muted-foreground">(Coach suggests {draft.suggestedWeeks})</span>
        </label>
        <div className="flex gap-2">
          <input className={num} aria-label="Weeks" inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value)} />
          <Button type="button" size="sm" variant="outline" onClick={() => setWeeks(String(draft.suggestedWeeks))}>
            Use {draft.suggestedWeeks}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">The plan is locked for this time; changes go through the Coach.</p>
      </div>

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
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setDraft(null)}>
          Start over
        </Button>
      </div>
    </div>
  );
}
