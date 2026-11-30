"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CardioDay } from "@/components/workout/program/CardioDay";
import { ExercisePicker } from "@/components/workout/program/ExercisePicker";
import { ExerciseVideoLink } from "@/components/workout/program/ExerciseVideo";
import { ProgramSetup } from "@/components/workout/program/ProgramSetup";
import { RestTimer } from "@/components/workout/program/RestTimer";
import { WeeklyGoalPicker } from "@/components/workout/program/WeeklyGoal";
import { localDateString } from "@/lib/coach-actions/dates";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/types";
import { dayTitle, parseCardioPlan, type CardioPlan } from "@/lib/workouts/cardio";
import { dayExercises, planAnchor, weekChoice, type DayExercise, type PlanExercise } from "@/lib/workouts/day-view";
import { exerciseSummary } from "@/lib/workouts/exercise-summary";
import { suggestNext } from "@/lib/workouts/progression";
import { buildRecords, recordFor } from "@/lib/workouts/records";
import { readWeeklyGoal, streakLine, weeklyStreak, WORKOUT_GOAL_KEY } from "@/lib/workouts/streak";
import { buildBlocks, nextGroup, parseExtras, roundDone, supersetLetter, supersetRows, type ExtraExercise } from "@/lib/workouts/superset";
import { allSets, lastTimeSets, nextTrainingPosition, type HistoryRow } from "@/lib/workouts/today";
import { normalizeExerciseName } from "@/lib/workouts/youtube";

type Program = {
  id: string;
  name: string;
  start_date: string;
  length_weeks: number;
  progression_note: string;
};
type Day = { id: string; position: number; name: string; focus: string; is_rest: boolean; cardio: CardioPlan | null };
type TodaySet = {
  id: string;
  exerciseId: string;
  exerciseName: string;
  setNumber: number;
  reps: number;
  weight: number | null;
  notes: string;
};
type Draft = { weight?: string; reps?: string; notes?: string };
type NewSuperset = { name: string; sets: number; reps: number; weight: number | null; keepInPlan: boolean };
/** Weekly versions (Phase 4.3), by plan exercise id: locked this week, picked on screen, done last week. */
type Choices = { locked: Record<string, string>; picked: Record<string, string>; lastWeek: Record<string, string> };

/** Shows each exercise under the version chosen for this week. */
function withChoices(list: DayExercise[], c: Choices): DayExercise[] {
  return list.map((e) =>
    e.options.length > 1 ? { ...e, name: weekChoice(e.options, c.locked[e.id], c.picked[e.id], c.lastWeek[e.id]) } : e
  );
}

const HISTORY_SESSIONS = 300;
const EXERCISE_COLUMNS =
  "id, day_id, position, name, target_sets, rep_min, rep_max, rest_seconds, increment, start_weight, weight_unit, notes, set_targets, superset_group, alternates";
const cell =
  "h-9 w-full min-w-0 rounded-md border border-border bg-transparent px-1 text-center text-base font-semibold text-foreground placeholder:font-normal placeholder:text-muted-foreground";

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The program's last week is over (same rule as the save route). */
function programFinished(p: Program): boolean {
  return daysBetween(p.start_date, localDateString(new Date(), tz())) >= p.length_weeks * 7;
}

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Most supersets a day can hold, and most exercises added to one workout (database limits). */
const MAX_GROUP = 30;
const MAX_EXTRAS = 30;

/**
 * Today-only exercises added before the first set is logged live in this
 * browser until the workout is saved (then they're stored with it).
 */
const pendingKey = (userId: string, dayId: string, ymd: string) => `macrofit_extras:${userId}:${dayId}:${ymd}`;
function readPending(key: string): ExtraExercise[] {
  try {
    return parseExtras(JSON.parse(window.localStorage.getItem(key) ?? "[]"));
  } catch {
    return [];
  }
}
function writePending(key: string, extras: ExtraExercise[]) {
  try {
    if (extras.length) window.localStorage.setItem(key, JSON.stringify(extras));
    else window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable: they stay for this visit only */
  }
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

/**
 * Today's workout from the active program (Phase 3, laid out in Phase 4.1):
 * every day of the program as a dropdown, every exercise (or superset) in the
 * day as a dropdown, and one row per set to log weight, reps and a note.
 * Tapping a set's number logs it and starts the rest timer.
 */
export function ProgramWorkout() {
  const supabase = useMemo(() => createBrowserSupabaseClient(), []);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [exercises, setExercises] = useState<PlanExercise[]>([]);
  const exercisesRef = useRef<PlanExercise[]>([]);
  exercisesRef.current = exercises;
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [todaySessionId, setTodaySessionId] = useState<string | null>(null);
  const [todaySets, setTodaySets] = useState<TodaySet[]>([]);
  // Latest sets, for callbacks that run later (e.g. a toast's Undo).
  const todaySetsRef = useRef<TodaySet[]>([]);
  todaySetsRef.current = todaySets;
  const [extras, setExtras] = useState<ExtraExercise[]>([]);
  const extrasRef = useRef<ExtraExercise[]>([]);
  const [dayId, setDayId] = useState<string | null>(null);
  /** Parts of today's cardio day logged so far (Phase 4.4). */
  const [cardioCount, setCardioCount] = useState(0);
  const cardioCountRef = useRef(0);
  /** The list for "Do a different day". */
  const [pickingDay, setPickingDay] = useState(false);
  const [openBlocks, setOpenBlocks] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [extraSets, setExtraSets] = useState<Record<string, number>>({});
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [addFor, setAddFor] = useState<DayExercise | null>(null);
  const [finished, setFinished] = useState(false);
  const [rest, setRest] = useState<{ signal: number; seconds: number | null }>({ signal: 0, seconds: null });
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [choices, setChoices] = useState<Choices>({ locked: {}, picked: {}, lastWeek: {} });
  const [programWeek, setProgramWeek] = useState(1);
  /** Versions locked by a set logged in this visit: deleting that set unlocks it again. */
  const lockedToday = useRef(new Set<string>());
  /** A new plan being read (or ready) in the background while this program runs (Phase 4.2). */
  const [pendingRead, setPendingRead] = useState<"reading" | "ready" | null>(null);
  const [goal, setGoal] = useState<number | null>(null);
  const [workoutDays, setWorkoutDays] = useState<string[]>([]);
  const sessionPromise = useRef<Promise<string | null> | null>(null);

  const putExtras = (next: ExtraExercise[]) => {
    extrasRef.current = next;
    setExtras(next);
  };

  /** Is a new plan being read (or ready) in the background? */
  async function checkPendingRead() {
    try {
      const r = await fetch("/api/workout-program/parse", { cache: "no-store" });
      const b = (r.ok ? await r.json() : null) as { status?: string } | null;
      setPendingRead(b?.status === "reading" || b?.status === "ready" ? (b.status as "reading" | "ready") : null);
    } catch {
      setPendingRead(null);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    sessionPromise.current = null;
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);
      const { data: goalRows } = await supabase
        .from("user_preferences")
        .select("key, value")
        .eq("user_id", user.id)
        .eq("key", WORKOUT_GOAL_KEY);
      setGoal(readWeeklyGoal(goalRows ?? []));
      const { data: prog } = await supabase
        .from("workout_programs")
        .select("id, name, start_date, length_weeks, progression_note")
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();
      setProgram(prog ?? null);
      if (!prog) return;
      void checkPendingRead();

      const { data: dayRows } = await supabase
        .from("workout_program_days")
        .select("id, position, name, focus, is_rest, cardio")
        .eq("program_id", prog.id)
        .order("position");
      const ds: Day[] = (dayRows ?? []).map((d) => ({ ...d, cardio: d.is_rest ? null : parseCardioPlan(d.cardio) }));
      setDays(ds);
      const { data: exRows } = ds.length
        ? await supabase
            .from("workout_program_exercises")
            .select(EXERCISE_COLUMNS)
            .in(
              "day_id",
              ds.map((d) => d.id)
            )
            .order("position")
        : { data: [] as PlanExercise[] };
      const exs: PlanExercise[] = exRows ?? [];
      setExercises(exs);
      const todayYmd = localDateString(new Date(), tz());
      const week = Math.max(1, Math.floor(daysBetween(prog.start_date, todayYmd) / 7) + 1);
      setProgramWeek(week);
      // Which version of each exercise was done this week and last week.
      const withOptions = exs.filter((e) => (e.alternates ?? []).length > 0).map((e) => e.id);
      const { data: choiceRows } = withOptions.length
        ? await supabase
            .from("workout_exercise_choices")
            .select("program_exercise_id, program_week, choice")
            .eq("user_id", user.id)
            .in("program_exercise_id", withOptions)
            .lte("program_week", week)
            .order("program_week", { ascending: false })
        : { data: [] as { program_exercise_id: string; program_week: number; choice: string }[] };
      const loaded: Choices = { locked: {}, picked: {}, lastWeek: {} };
      // Newest first: this week's locks, then the most recent earlier week (weeks can be skipped).
      for (const r of choiceRows ?? []) {
        if (r.program_week === week) loaded.locked[r.program_exercise_id] = r.choice;
        else loaded.lastWeek[r.program_exercise_id] ??= r.choice;
      }
      const unsavedLocks: { id: string; choice: string }[] = [];

      const { data: sessions } = await supabase
        .from("workout_sessions")
        .select("id, logged_at, program_day_id, extra_exercises, workout_sets(id, exercise_name, sets, reps, weight, set_number, notes)")
        .eq("user_id", user.id)
        .order("logged_at", { ascending: false })
        .limit(HISTORY_SESSIONS);
      const ss = sessions ?? [];
      const today = localDateString(new Date(), tz());
      const rows: HistoryRow[] = [];
      for (const s of ss) {
        for (const w of s.workout_sets ?? []) {
          rows.push({
            sessionId: s.id,
            loggedAt: s.logged_at,
            exerciseName: w.exercise_name,
            setNumber: w.set_number,
            sets: w.sets,
            reps: w.reps,
            weight: w.weight,
          });
        }
      }
      setHistory(rows);

      const dayIds = new Set(ds.map((d) => d.id));
      const lastProgramSession = ss.find((s) => s.program_day_id && dayIds.has(s.program_day_id));
      const lastDay = lastProgramSession ? ds.find((d) => d.id === lastProgramSession.program_day_id) : undefined;

      const resuming = Boolean(
        lastProgramSession && lastDay && localDateString(new Date(lastProgramSession.logged_at), tz()) === today
      );
      // Streak days, minus the session being resumed (today counts via todaySessionId).
      setWorkoutDays(
        ss.filter((s) => !(resuming && s.id === lastProgramSession!.id)).map((s) => localDateString(new Date(s.logged_at), tz()))
      );
      let activeDay: string | null;
      let resumedSets: TodaySet[] = [];
      let resumedExtras: ExtraExercise[] = [];
      if (resuming && lastProgramSession && lastDay) {
        // Resume today's workout.
        setTodaySessionId(lastProgramSession.id);
        resumedExtras = parseExtras(lastProgramSession.extra_exercises);
        // Saved sets have only a name: match each to the exercise with that name (or option) on the day.
        const onDay = dayExercises(exs, lastDay.id, resumedExtras);
        // Two exercises with the same name: each set goes to the first one without that set number yet.
        const taken = new Set<string>();
        const slotFor = (name: string, n: number) => {
          // An exercise with exactly that name first, then one that has it as a weekly version.
          const exact = onDay.filter((e) => e.name === name);
          const same = exact.length ? exact : onDay.filter((e) => e.options.includes(name));
          const pick = same.find((e) => !taken.has(`${e.id}:${n}`)) ?? same[0];
          if (pick) {
            taken.add(`${pick.id}:${n}`);
            // A set logged under a version locks it for the week; save the lock if it went missing.
            if (pick.options.length > 1 && !pick.extra && !loaded.locked[pick.id]) {
              loaded.locked[pick.id] = name;
              unsavedLocks.push({ id: pick.id, choice: name });
            }
          }
          return pick?.id ?? "";
        };
        resumedSets = (lastProgramSession.workout_sets ?? [])
          .filter((w) => w.set_number !== null)
          .map((w) => ({
            id: w.id,
            exerciseId: slotFor(w.exercise_name, w.set_number!),
            exerciseName: w.exercise_name,
            setNumber: w.set_number!,
            reps: w.reps,
            weight: w.weight,
            notes: w.notes ?? "",
          }));
        activeDay = lastDay.id;
      } else {
        setTodaySessionId(null);
        const pos = nextTrainingPosition(
          ds.filter((d) => !d.is_rest).map((d) => d.position),
          lastDay?.position ?? null
        );
        activeDay = ds.find((d) => d.position === pos)?.id ?? ds[0]?.id ?? null;
        if (activeDay) resumedExtras = readPending(pendingKey(user.id, activeDay, today));
      }
      setChoices(loaded);
      if (unsavedLocks.length) {
        void supabase.from("workout_exercise_choices").upsert(
          unsavedLocks.map((l) => ({ user_id: user.id, program_exercise_id: l.id, program_week: week, choice: l.choice })),
          { onConflict: "program_exercise_id,program_week", ignoreDuplicates: true }
        );
      }
      setTodaySets(resumedSets);
      putExtras(resumedExtras);
      setDayId(activeDay);
      setPickingDay(false);
      // Open the first exercise (or superset) that isn't finished yet.
      if (activeDay) {
        const blocks = buildBlocks(dayExercises(exs, activeDay, resumedExtras));
        const first = blocks.find((b) =>
          b.some((e) => resumedSets.filter((s) => s.exerciseId === e.id).length < e.targetSets)
        );
        setOpenBlocks(new Set(first ? [first[0]!.id] : []));
      }
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  // While a new plan is being read, keep the banner current.
  useEffect(() => {
    if (pendingRead !== "reading" || replacing) return;
    const t = setInterval(() => void checkPendingRead(), 5000);
    return () => clearInterval(t);
  }, [pendingRead, replacing]);

  const day = days.find((d) => d.id === dayId) ?? null;
  const todayExercises = useMemo(
    () => (dayId ? withChoices(dayExercises(exercises, dayId, extras), choices) : []),
    [exercises, dayId, extras, choices]
  );

  async function ensureSession(): Promise<string | null> {
    if (todaySessionId) return todaySessionId;
    if (!sessionPromise.current) {
      sessionPromise.current = (async () => {
        const { data, error } = await supabase
          .from("workout_sessions")
          .insert({
            user_id: userId!,
            logged_at: new Date().toISOString(),
            program_day_id: dayId,
            extra_exercises: extrasRef.current as unknown as Json,
          })
          .select("id")
          .single();
        if (error || !data) {
          toast.error(error?.message ?? "Couldn't start the workout.");
          sessionPromise.current = null;
          return null;
        }
        setTodaySessionId(data.id);
        if (dayId) writePending(pendingKey(userId!, dayId, localDateString(new Date(), tz())), []);
        return data.id;
      })();
    }
    return sessionPromise.current;
  }

  function recordsFor(name: string, before: TodaySet[]) {
    return buildRecords([
      ...allSets(history, name, todaySessionId),
      ...before.map((s) => ({ reps: s.reps, weight: s.weight })),
    ]);
  }

  function setCount(e: DayExercise): number {
    const logged = todaySets.filter((s) => s.exerciseId === e.id);
    return Math.max(e.targetSets + (extraSets[e.id] ?? 0), ...logged.map((s) => s.setNumber));
  }

  async function logSet(ex: DayExercise, setNumber: number, planned: { weight: number | null; reps: number }, block: DayExercise[]) {
    const k = `${ex.id}:${setNumber}`;
    const d = drafts[k];
    const repsText = d?.reps ?? String(planned.reps);
    const weightText = d?.weight ?? (planned.weight === null ? "" : String(planned.weight));
    const reps = Number(repsText);
    const weight = weightText.trim() === "" ? null : Number(weightText);
    const notes = (d?.notes ?? "").trim().slice(0, 200);
    if (!Number.isInteger(reps) || reps < 1) return toast.error("Enter the reps you did.");
    if (weight !== null && (!Number.isFinite(weight) || weight < 0)) return toast.error("Weight must be a number.");
    if (!userId || busy) return;
    setBusy(true);
    try {
      const sid = await ensureSession();
      if (!sid) return;
      const { data, error } = await supabase
        .from("workout_sets")
        .insert({ session_id: sid, exercise_name: ex.name, sets: 1, reps, weight, unit: ex.weightUnit, set_number: setNumber, notes })
        .select("id")
        .single();
      if (error || !data) {
        toast.error(error?.message ?? "Couldn't save the set.");
        if (!todaySets.length) await dropEmptySession(sid);
        return;
      }
      // The first set logged locks this week's version of the exercise.
      if (ex.options.length > 1 && !ex.extra && !choices.locked[ex.id]) {
        lockedToday.current.add(ex.id);
        setChoices((c) => ({ ...c, locked: { ...c.locked, [ex.id]: ex.name } }));
        const { error: choiceErr } = await supabase
          .from("workout_exercise_choices")
          .upsert(
            { user_id: userId, program_exercise_id: ex.id, program_week: programWeek, choice: ex.name },
            { onConflict: "program_exercise_id,program_week", ignoreDuplicates: true }
          );
        if (choiceErr) console.error("Couldn't save this week's version", choiceErr.message);
      }
      const before = todaySets.filter((s) => s.exerciseName === ex.name);
      const pr = recordFor({ reps, weight }, recordsFor(ex.name, before));
      const next = [...todaySets, { id: data.id, exerciseId: ex.id, exerciseName: ex.name, setNumber, reps, weight, notes }];
      setTodaySets(next);
      setFinished(false);
      if (block.length > 1) {
        // Superset: rest once the whole round is done.
        const counts = block.map((m) => setCount(m));
        const logged = block.map((m) => next.filter((s) => s.exerciseId === m.id).map((s) => s.setNumber));
        if (roundDone(counts, logged, setNumber)) {
          const rests = block.map((m) => m.restSeconds).filter((s): s is number => s !== null);
          setRest((r) => ({ signal: r.signal + 1, seconds: rests.length ? Math.max(...rests) : null }));
        }
      } else {
        setRest((r) => ({ signal: r.signal + 1, seconds: ex.restSeconds }));
      }
      if (pr === "weight") toast.success(`🏆 New PR: heaviest ${ex.name}!`);
      else if (pr === "reps") toast.success(`🏆 New PR: most reps at this weight on ${ex.name}!`);
    } finally {
      setBusy(false);
    }
  }

  /** Nothing logged: remove the empty session so it doesn't count as a workout. */
  async function dropEmptySession(sid: string) {
    const { error } = await supabase.from("workout_sessions").delete().eq("id", sid);
    if (error) {
      toast.error("Couldn't clear the empty workout. Reload and try again.");
      return;
    }
    setTodaySessionId(null);
    sessionPromise.current = null;
  }

  async function deleteSet(s: TodaySet) {
    if (busy) return;
    setBusy(true);
    setMenuFor(null);
    try {
      const { error } = await supabase.from("workout_sets").delete().eq("id", s.id);
      if (error) return void toast.error(error.message);
      const left = todaySets.filter((x) => x.id !== s.id);
      setTodaySets(left);
      // The set that locked this week's version is gone: the version can be changed again.
      if (lockedToday.current.has(s.exerciseId) && !left.some((x) => x.exerciseId === s.exerciseId)) {
        lockedToday.current.delete(s.exerciseId);
        await supabase
          .from("workout_exercise_choices")
          .delete()
          .eq("program_exercise_id", s.exerciseId)
          .eq("program_week", programWeek);
        setChoices((c) => {
          const locked = { ...c.locked };
          delete locked[s.exerciseId];
          return { ...c, locked };
        });
      }
      if (!left.length && todaySessionId) await dropEmptySession(todaySessionId);
    } finally {
      setBusy(false);
    }
  }

  /** "+ Add superset": into the plan (default) or into today's workout only. */
  async function addSuperset(anchor: DayExercise, x: NewSuperset): Promise<boolean> {
    if (!dayId || !userId) return false;
    const key = normalizeExerciseName(x.name);
    if (todayExercises.some((e) => e.options.some((o) => normalizeExerciseName(o) === key) || normalizeExerciseName(e.name) === key)) {
      toast.error(`${x.name} is already in today's workout.`);
      return false;
    }
    if (x.keepInPlan) {
      const rootId = planAnchor(anchor.id, extrasRef.current);
      const root = exercises.find((e) => e.id === rootId);
      if (!root) {
        toast.error("Couldn't find that exercise in your plan.");
        return false;
      }
      const onDay = exercises.filter((e) => e.day_id === dayId);
      const group = root.superset_group ?? nextGroup(onDay.map((e) => e.superset_group));
      if (group > MAX_GROUP) {
        toast.error("This day already has as many supersets as it can hold.");
        return false;
      }
      const { data, error } = await supabase
        .from("workout_program_exercises")
        .insert({
          day_id: dayId,
          position: Math.max(0, ...onDay.map((e) => e.position)) + 1,
          name: x.name,
          target_sets: x.sets,
          rep_min: x.reps,
          rep_max: x.reps,
          start_weight: x.weight,
          weight_unit: root.weight_unit,
          superset_group: group,
        })
        .select(EXERCISE_COLUMNS)
        .single();
      if (error || !data) {
        toast.error(error?.message ?? "Couldn't add it to your plan.");
        return false;
      }
      if (root.superset_group === null) {
        const { error: upErr } = await supabase.from("workout_program_exercises").update({ superset_group: group }).eq("id", root.id);
        if (upErr) {
          await supabase.from("workout_program_exercises").delete().eq("id", data.id);
          toast.error(upErr.message);
          return false;
        }
      }
      setExercises((list) => [...list.map((e) => (e.id === root.id ? { ...e, superset_group: group } : e)), data]);
      const hadGroup = root.superset_group;
      toast.success(`${x.name} added to your plan as a superset.`, {
        duration: 8000,
        action: { label: "Undo", onClick: () => void undoPlanAdd(data.id, root.id, hadGroup) },
      });
    } else {
      if (extrasRef.current.length >= MAX_EXTRAS) {
        toast.error("Today's workout already has as many added exercises as it can hold.");
        return false;
      }
      const next = [
        ...extrasRef.current,
        { key: newKey(), name: x.name, sets: x.sets, reps: x.reps, weight: x.weight, unit: anchor.weightUnit, anchor: anchor.id },
      ];
      if (!(await storeExtras(next))) return false;
    }
    const blockId = buildBlocks(todayExercises).find((b) => b.some((e) => e.id === anchor.id))?.[0]?.id;
    if (blockId) setOpenBlocks((o) => new Set(o).add(blockId));
    setAddFor(null);
    if (!x.keepInPlan) toast.success(`${x.name} added to today's workout.`);
    return true;
  }

  /**
   * Saves today-only exercises: with the workout once it exists (waiting for
   * one being created), otherwise in this browser until the first set.
   */
  async function storeExtras(next: ExtraExercise[]): Promise<boolean> {
    const sid = todaySessionId ?? (sessionPromise.current ? await sessionPromise.current : null);
    if (sid) {
      const { error } = await supabase
        .from("workout_sessions")
        .update({ extra_exercises: next as unknown as Json })
        .eq("id", sid);
      if (error) {
        toast.error(error.message);
        return false;
      }
    } else if (userId && dayId) {
      writePending(pendingKey(userId, dayId, localDateString(new Date(), tz())), next);
    }
    putExtras(next);
    return true;
  }

  /** Undo a "Keep in plan" add: remove it again and put the pairing back as it was. */
  async function undoPlanAdd(addedId: string, rootId: string, rootGroup: number | null) {
    if (todaySetsRef.current.some((s) => s.exerciseId === addedId)) {
      toast.error("You've logged sets on it. Change your program to remove it.");
      return;
    }
    const added = exercisesRef.current.find((e) => e.id === addedId);
    if (!added) return;
    const { error } = await supabase.from("workout_program_exercises").delete().eq("id", addedId);
    if (error) return void toast.error(error.message);
    // The pairing was made by this add: undo it only if nothing else joined since.
    const stillPaired = exercisesRef.current.some(
      (e) => e.id !== addedId && e.id !== rootId && e.day_id === added.day_id && e.superset_group === added.superset_group
    );
    let resetRoot = rootGroup === null && !stillPaired;
    if (resetRoot) {
      const { error: upErr } = await supabase.from("workout_program_exercises").update({ superset_group: null }).eq("id", rootId);
      if (upErr) {
        toast.error(upErr.message);
        resetRoot = false;
      }
    }
    setExercises((list) =>
      list.filter((e) => e.id !== addedId).map((e) => (e.id === rootId && resetRoot ? { ...e, superset_group: null } : e))
    );
    // Today-only exercises added under it stay paired with what it was paired with.
    if (extrasRef.current.some((x) => x.anchor === addedId)) {
      await storeExtras(extrasRef.current.map((x) => (x.anchor === addedId ? { ...x, anchor: rootId } : x)));
    }
  }

  /** Take a today-only exercise back out (before any set is logged on it). */
  async function removeExtra(ex: DayExercise) {
    const gone = extrasRef.current.find((x) => `x:${x.key}` === ex.id);
    if (!gone) return;
    // Anything added under it moves up to what it was added under.
    const next = extrasRef.current
      .filter((x) => x !== gone)
      .map((x) => (x.anchor === ex.id ? { ...x, anchor: gone.anchor } : x));
    await storeExtras(next);
  }

  function toggle(set: Set<string>, id: string): Set<string> {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }

  if (loading) return <p className="p-4 text-sm text-muted-foreground">Loading your program…</p>;

  if (!program || replacing) {
    return (
      <div>
        {replacing ? (
          <Button type="button" variant="ghost" size="sm" className="ml-4 mt-2" onClick={() => setReplacing(false)}>
            ← Back to my program
          </Button>
        ) : null}
        <ProgramSetup
          replacing={program !== null && !programFinished(program)}
          onSaved={() => {
            setReplacing(false);
            void load();
          }}
        />
      </div>
    );
  }

  const today = localDateString(new Date(), tz());
  const week = Math.max(1, Math.floor(daysBetween(program.start_date, today) / 7) + 1);
  const programDone = programFinished(program);
  // Anything logged today (or a workout already started) keeps today's day.
  const started = todaySets.length > 0 || cardioCount > 0 || todaySessionId !== null;
  // Today counts as soon as a set is logged.
  const streakDays = todaySessionId ? [...workoutDays, today] : workoutDays;
  const dateLabel = new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" });

  function finish() {
    if (!started) return void toast.error("Log a set first.");
    setFinished(true);
    setOpenBlocks(new Set());
    setMenuFor(null);
  }

  // ---- One set row ----
  function setRow(ex: DayExercise, n: number, label: string, block: DayExercise[]) {
    const last = lastTimeSets(history, ex.name, todaySessionId);
    const sugg = suggestNext(
      {
        targetSets: ex.targetSets,
        repMin: ex.repMin,
        repMax: ex.repMax,
        increment: ex.increment,
        startWeight: ex.startWeight,
        setTargets: ex.setTargets,
        weightUnit: ex.weightUnit,
      },
      last
    );
    const logged = todaySets.filter((s) => s.exerciseId === ex.id);
    const done = logged.find((s) => s.setNumber === n);
    const sg = sugg.sets[n - 1] ?? sugg.sets[sugg.sets.length - 1];
    const planned = { weight: sg?.weight ?? null, reps: sg?.targetReps ?? ex.repMin };
    const k = `${ex.id}:${n}`;
    const d = drafts[k];
    const patch = (p: Draft) => setDrafts((x) => ({ ...x, [k]: { ...x[k], ...p } }));
    const rowKey = `${ex.id}:${n}`;

    if (done) {
      const pr = recordFor(
        { reps: done.reps, weight: done.weight },
        recordsFor(
          ex.name,
          logged.filter((s) => todaySets.indexOf(s) < todaySets.indexOf(done))
        )
      );
      return (
        <div key={rowKey} className="border-t border-border/60 py-2">
          <div className="grid grid-cols-[2.25rem_1fr_1fr_1.5fr_2rem] items-center gap-2">
            <span
              role="img"
              className="flex size-8 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-semibold text-white"
              aria-label={`Set ${label} done`}
            >
              {label}
            </span>
            <span className="text-base font-semibold text-foreground">{done.weight ?? "BW"}</span>
            <span className="text-base font-semibold text-foreground">
              {done.reps} {pr ? <span aria-label="Personal record">🏆</span> : null}
            </span>
            <span className="truncate text-sm text-foreground">{done.notes}</span>
            <button
              type="button"
              className="text-lg leading-none text-[var(--accent)]"
              aria-label={`More for set ${label}`}
              aria-expanded={menuFor === rowKey}
              onClick={() => setMenuFor(menuFor === rowKey ? null : rowKey)}
            >
              ⋯
            </button>
          </div>
          {menuFor === rowKey ? (
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setMenuFor(null)}>
                Cancel
              </Button>
              <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void deleteSet(done)}>
                Delete set
              </Button>
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <div key={rowKey} className="grid grid-cols-[2.25rem_1fr_1fr_1.5fr_2rem] items-center gap-2 border-t border-border/60 py-2">
        <button
          type="button"
          disabled={busy}
          className="flex size-8 items-center justify-center rounded-full border-2 border-[var(--accent)] text-[11px] font-semibold text-foreground"
          aria-label={`Log set ${label}`}
          onClick={() => void logSet(ex, n, planned, block)}
        >
          {label}
        </button>
        <input
          className={cell}
          inputMode="decimal"
          aria-label={`Set ${label} weight`}
          placeholder={planned.weight === null ? "BW" : String(planned.weight)}
          value={d?.weight ?? ""}
          onChange={(e) => patch({ weight: e.target.value })}
        />
        <input
          className={cell}
          inputMode="numeric"
          aria-label={`Set ${label} reps`}
          placeholder={String(planned.reps)}
          value={d?.reps ?? ""}
          onChange={(e) => patch({ reps: e.target.value })}
        />
        <input
          className={`${cell} text-left text-sm font-normal`}
          aria-label={`Set ${label} notes`}
          maxLength={200}
          placeholder="Note"
          value={d?.notes ?? ""}
          onChange={(e) => patch({ notes: e.target.value })}
        />
        <span />
      </div>
    );
  }

  // ---- Coach's line and "last time" for one exercise ----
  function exerciseInfo(ex: DayExercise, letter: string | null) {
    const last = lastTimeSets(history, ex.name, todaySessionId);
    const sugg = suggestNext(
      {
        targetSets: ex.targetSets,
        repMin: ex.repMin,
        repMax: ex.repMax,
        increment: ex.increment,
        startWeight: ex.startWeight,
        setTargets: ex.setTargets,
        weightUnit: ex.weightUnit,
      },
      last
    );
    return (
      <div key={ex.id} className="space-y-1">
        <div className="flex items-center gap-2">
          {letter ? (
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-[11px] text-foreground">
              {letter}
            </span>
          ) : null}
          <ExerciseVideoLink key={ex.name} name={ex.name} />
          {ex.extra ? <span className="text-[10px] uppercase tracking-wide text-muted-foreground">today only</span> : null}
          {ex.extra && !todaySets.some((s) => s.exerciseId === ex.id) ? (
            <button type="button" className="ml-auto text-xs text-muted-foreground underline" onClick={() => void removeExtra(ex)}>
              Remove
            </button>
          ) : null}
        </div>
        {ex.options.length > 1 ? (
          <div className="space-y-1">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={`This week's version of ${ex.name}`}>
              {ex.options.map((o) => {
                const lockedTo = choices.locked[ex.id];
                const on = o === ex.name;
                return (
                  <button
                    key={o}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={Boolean(lockedTo) && !on}
                    className={`rounded-full border px-3 py-1 text-xs ${
                      on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-border text-foreground disabled:opacity-40"
                    }`}
                    onClick={() => !lockedTo && setChoices((c) => ({ ...c, picked: { ...c.picked, [ex.id]: o } }))}
                  >
                    {on && lockedTo ? "🔒 " : ""}
                    {o}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {choices.locked[ex.id]
                ? `Locked for week ${programWeek}. You can switch next week.`
                : "Pick this week's version. It locks when you log the first set."}
            </p>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {exerciseSummary({
            sets: ex.targetSets,
            repMin: ex.repMin,
            repMax: ex.repMax,
            restSeconds: ex.restSeconds,
            increment: ex.increment,
            weightUnit: ex.weightUnit,
            setTargets: ex.setTargets,
          })}
          {ex.notes ? ` · ${ex.notes}` : ""}
        </p>
        <p className="text-xs text-[var(--accent)]">{sugg.note}</p>
        {last.length ? (
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Last time: {last.map((s) => `${s.weight ?? "BW"}×${s.reps}`).join(", ")}</p>
            <button
              type="button"
              className="shrink-0 text-xs text-[var(--accent)] underline"
              onClick={() => {
                setExtraSets((x) => ({ ...x, [ex.id]: Math.max(x[ex.id] ?? 0, last.length - ex.targetSets) }));
                setDrafts((d) => {
                  const next = { ...d };
                  last.forEach((s) => {
                    const k = `${ex.id}:${s.setNumber}`;
                    next[k] = { ...next[k], weight: s.weight === null ? "" : String(s.weight), reps: String(s.reps) };
                  });
                  return next;
                });
              }}
            >
              Same as last time
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  // ---- One exercise or superset, as a dropdown ----
  function blockCard(block: DayExercise[]) {
    const id = block[0]!.id;
    const open = openBlocks.has(id);
    const isSuperset = block.length > 1;
    const counts = block.map((e) => setCount(e));
    const total = counts.reduce((a, b) => a + b, 0);
    const done = block.reduce((a, e) => a + todaySets.filter((s) => s.exerciseId === e.id).length, 0);
    const complete = done >= total && total > 0;
    const units = Array.from(new Set(block.map((e) => e.weightUnit)));
    const unit = units.length === 1 ? units[0]! : "";
    const rows = isSuperset
      ? supersetRows(counts).map((r) => ({ ex: block[r.member]!, n: r.setNumber, label: `${supersetLetter(r.member)}${r.setNumber}` }))
      : Array.from({ length: counts[0]! }, (_, i) => ({ ex: block[0]!, n: i + 1, label: String(i + 1) }));

    return (
      <div key={id} className="rounded-2xl border border-border bg-[var(--surface)]">
        <button
          type="button"
          className="flex w-full items-start gap-3 p-3 text-left"
          aria-expanded={open}
          onClick={() => setOpenBlocks((o) => toggle(o, id))}
        >
          <span className="min-w-0 flex-1 space-y-1">
            {isSuperset ? (
              <>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">Superset</span>
                {block.map((e, i) => (
                  <span key={e.id} className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-[10px]">
                      {supersetLetter(i)}
                    </span>
                    <span className="truncate">{e.name}</span>
                  </span>
                ))}
              </>
            ) : (
              <span className="block truncate text-sm font-semibold text-foreground">{block[0]!.name}</span>
            )}
          </span>
          <span className={`shrink-0 text-xs ${complete ? "text-[var(--accent)]" : "text-muted-foreground"}`}>
            {complete ? "✓ " : ""}
            {done}/{total}
          </span>
          <span className="shrink-0 text-muted-foreground" aria-hidden>
            {open ? "▾" : "▸"}
          </span>
        </button>

        {open ? (
          <div className="space-y-3 px-3 pb-3">
            <div className="space-y-3">{block.map((e, i) => exerciseInfo(e, isSuperset ? supersetLetter(i) : null))}</div>
            <div>
              <div className="grid grid-cols-[2.25rem_1fr_1fr_1.5fr_2rem] gap-2 pb-1 text-[11px] text-muted-foreground">
                <span />
                <span className="text-center">{unit || "Weight"}</span>
                <span className="text-center">Reps</span>
                <span>Notes</span>
                <span />
              </div>
              {rows.map((r) => setRow(r.ex, r.n, r.label, block))}
              {!done ? <p className="pt-1 text-[11px] text-muted-foreground">Tap a set&apos;s number to log it. Blank = the plan&apos;s number.</p> : null}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
              <button
                type="button"
                className="text-sm font-medium text-[var(--accent)]"
                onClick={() => setExtraSets((x) => ({ ...x, ...Object.fromEntries(block.map((e) => [e.id, (x[e.id] ?? 0) + 1])) }))}
              >
                ⊕ {isSuperset ? "Add round" : "Add set"}
              </button>
              <button type="button" className="text-sm font-medium text-[var(--accent)]" onClick={() => setAddFor(block[block.length - 1]!)}>
                ⛓ Add superset
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  /** Switch today to another day of the program (only before anything is logged). */
  function switchDay(d: Day) {
    if (started) return;
    if (userId && dayId) writePending(pendingKey(userId, dayId, today), []);
    setDayId(d.id);
    putExtras(userId ? readPending(pendingKey(userId, d.id, today)) : []);
    setFinished(false);
    setPickingDay(false);
    const first = buildBlocks(dayExercises(exercises, d.id, []))[0];
    setOpenBlocks(new Set(first ? [first[0]!.id] : []));
  }

  /** Today's workout with nothing logged (no sets, no cardio) doesn't count: remove it. */
  async function clearEmptyWorkout() {
    const sid = todaySessionId ?? (sessionPromise.current ? await sessionPromise.current : null);
    if (sid && !todaySetsRef.current.length && cardioCountRef.current === 0) await dropEmptySession(sid);
  }

  /** Cardio logs on today's cardio day: the workout counts once one is logged; none left clears it. */
  function onCardioLogs(count: number) {
    const before = cardioCountRef.current;
    cardioCountRef.current = count;
    setCardioCount(count);
    if (count === 0 && before > 0) void clearEmptyWorkout();
  }

  const todayBlocks = buildBlocks(todayExercises);
  const loggedExercises = new Set(todaySets.map((s) => s.exerciseName)).size;
  const isStrength = Boolean(day && !day.is_rest && !day.cardio);
  const trainingPositions = days.filter((d) => !d.is_rest).map((d) => d.position);
  const nextPos = day ? nextTrainingPosition(trainingPositions, day.position) : null;
  const upNext = days.find((d) => d.position === nextPos && d.id !== dayId) ?? null;

  return (
    <div className="space-y-3 p-4">
      <div className="supp-card space-y-1" data-tour="workout-program">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-wide text-foreground">{program.name}</h2>
          <Button type="button" size="sm" variant="ghost" onClick={() => setReplacing(true)}>
            {programDone ? "Next program" : "Change program"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {programDone ? `Program complete (${program.length_weeks} weeks) 🎉` : `Week ${week} of ${program.length_weeks}`}
        </p>
        {pendingRead ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
            <span className="text-xs text-foreground">
              {pendingRead === "ready" ? "📄 Your new plan is ready to review." : "📄 Coach is reading your new plan…"}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => setReplacing(true)}>
              {pendingRead === "ready" ? "Review" : "View"}
            </Button>
          </div>
        ) : null}
        {userId ? (
          goal === null ? (
            <WeeklyGoalPicker userId={userId} goal={goal} onChange={setGoal} />
          ) : (
            <p className="text-xs text-foreground">{streakLine(weeklyStreak(streakDays, goal, today))}</p>
          )
        ) : null}
      </div>

      {/* Only today's day shows (Phase 4.4): its title, then everything done that day. */}
      {day ? (
        <div className="flex items-center gap-2 px-1">
          <span className="text-xs text-muted-foreground">Day {day.position}</span>
          <h3 className="min-w-0 flex-1 truncate text-lg font-semibold text-foreground">{dayTitle(day.name, day.focus)}</h3>
          <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold uppercase text-white">Today</span>
        </div>
      ) : null}

      {isStrength ? (
        <div className="sticky top-0 z-20 space-y-2 rounded-2xl border border-border bg-[var(--bg)] p-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
              onClick={finish}
            >
              Finish
            </button>
            <span className="text-sm font-semibold text-foreground">{dateLabel}</span>
            <span className="ml-auto text-xs text-muted-foreground">
              {todaySets.length} set{todaySets.length === 1 ? "" : "s"}
            </span>
          </div>
          <RestTimer startSignal={rest.signal} seconds={rest.seconds} />
        </div>
      ) : null}

      {finished ? (
        <div className="supp-card space-y-2 text-center" role="status">
          <p className="text-base font-semibold text-foreground">💪 Workout done</p>
          <p className="text-sm text-muted-foreground">
            {todaySets.length} set{todaySets.length === 1 ? "" : "s"} across {loggedExercises} exercise{loggedExercises === 1 ? "" : "s"}. Everything is saved.
          </p>
          <Button type="button" size="sm" variant="ghost" onClick={() => setFinished(false)}>
            Keep logging
          </Button>
        </div>
      ) : null}

      {day?.is_rest ? <p className="supp-card text-sm text-muted-foreground">Rest day. Rest days never break your streak.</p> : null}
      {day && day.cardio && userId ? (
        <CardioDay
          key={day.id}
          dayId={day.id}
          dayNumber={day.position}
          title={dayTitle(day.name, day.focus)}
          plan={day.cardio}
          userId={userId}
          ensureSession={ensureSession}
          onLogsChange={onCardioLogs}
          onLogFailed={() => void clearEmptyWorkout()}
        />
      ) : null}
      {isStrength ? <div className="space-y-2">{todayBlocks.map((b) => blockCard(b))}</div> : null}

      <div className="space-y-2 px-1 pt-2">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {upNext ? `Up next: Day ${upNext.position} · ${dayTitle(upNext.name, upNext.focus)}` : ""}
          </span>
          {!started ? (
            <button type="button" className="shrink-0 text-xs text-[var(--accent)]" aria-expanded={pickingDay} onClick={() => setPickingDay((p) => !p)}>
              {pickingDay ? "Close" : "Do a different day"}
            </button>
          ) : null}
        </div>
        {pickingDay && !started ? (
          <div className="overflow-hidden rounded-2xl border border-border">
            {days.map((d) => (
              <button
                key={d.id}
                type="button"
                disabled={d.id === dayId}
                className="flex w-full items-center gap-2 border-t border-border px-3 py-3 text-left first:border-t-0 disabled:opacity-50"
                onClick={() => switchDay(d)}
              >
                <span className="w-12 shrink-0 text-xs text-muted-foreground">Day {d.position}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{dayTitle(d.name, d.focus)}</span>
                <span className="text-xs text-muted-foreground">{d.id === dayId ? "Today" : d.is_rest ? "Rest" : d.cardio ? "Cardio" : ""}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <ExercisePicker
        open={addFor !== null}
        title="Add superset"
        subtitle={addFor ? `Paired with ${addFor.name}. You go back and forth between them and rest after each round.` : undefined}
        purpose="superset"
        anchor={addFor?.name ?? ""}
        dayExercises={todayExercises.map((e) => e.name)}
        withSets={{ unit: addFor?.weightUnit ?? "" }}
        confirmLabel="Add superset"
        onCancel={() => setAddFor(null)}
        onPick={(x) =>
          addFor && x.sets !== null && x.reps !== null
            ? addSuperset(addFor, { name: x.name, sets: x.sets, reps: x.reps, weight: x.weight, keepInPlan: x.keepInPlan })
            : false
        }
      />
    </div>
  );
}
