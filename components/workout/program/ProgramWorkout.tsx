"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ExerciseVideoLink } from "@/components/workout/program/ExerciseVideo";
import { ProgramSetup } from "@/components/workout/program/ProgramSetup";
import { RestTimer } from "@/components/workout/program/RestTimer";
import { WeeklyGoalPicker } from "@/components/workout/program/WeeklyGoal";
import { localDateString } from "@/lib/coach-actions/dates";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { exerciseSummary, parseSetTargets } from "@/lib/workouts/exercise-summary";
import { suggestNext } from "@/lib/workouts/progression";
import { buildRecords, recordFor } from "@/lib/workouts/records";
import { readWeeklyGoal, streakLine, weeklyStreak, WORKOUT_GOAL_KEY } from "@/lib/workouts/streak";
import { allSets, lastTimeSets, nextTrainingPosition, type HistoryRow } from "@/lib/workouts/today";

type Program = {
  id: string;
  name: string;
  start_date: string;
  length_weeks: number;
  progression_note: string;
};
type Day = { id: string; position: number; name: string; focus: string; is_rest: boolean };
type Exercise = {
  id: string;
  day_id: string;
  position: number;
  name: string;
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rest_seconds: number | null;
  increment: number | null;
  start_weight: number | null;
  weight_unit: string;
  notes: string;
  set_targets: unknown;
};
type TodaySet = { id: string; exerciseId: string; exerciseName: string; setNumber: number; reps: number; weight: number | null };

const HISTORY_SESSIONS = 300;
const cell = "h-10 w-20 rounded-md border border-border bg-transparent px-1 text-center text-base text-foreground";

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

/**
 * Today's workout from the active program (Phase 3): the next training day in
 * rotation, each exercise with its video, target, the coach's suggestion from
 * last time, and one row per set to log weight and reps. Logging a set starts
 * the rest timer and flags personal records.
 */
export function ProgramWorkout() {
  const supabase = useMemo(() => createBrowserSupabaseClient(), []);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [todaySessionId, setTodaySessionId] = useState<string | null>(null);
  const [todaySets, setTodaySets] = useState<TodaySet[]>([]);
  const [dayId, setDayId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { weight: string; reps: string }>>({});
  const [extra, setExtra] = useState<Record<string, number>>({});
  const [rest, setRest] = useState<{ signal: number; seconds: number | null }>({ signal: 0, seconds: null });
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [goal, setGoal] = useState<number | null>(null);
  const [workoutDays, setWorkoutDays] = useState<string[]>([]);
  const sessionPromise = useRef<Promise<string | null> | null>(null);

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

      const { data: dayRows } = await supabase
        .from("workout_program_days")
        .select("id, position, name, focus, is_rest")
        .eq("program_id", prog.id)
        .order("position");
      const ds = dayRows ?? [];
      setDays(ds);
      const { data: exRows } = ds.length
        ? await supabase
            .from("workout_program_exercises")
            .select("id, day_id, position, name, target_sets, rep_min, rep_max, rest_seconds, increment, start_weight, weight_unit, notes, set_targets")
            .in(
              "day_id",
              ds.map((d) => d.id)
            )
            .order("position")
        : { data: [] as Exercise[] };
      const exs = exRows ?? [];
      setExercises(exs);

      const { data: sessions } = await supabase
        .from("workout_sessions")
        .select("id, logged_at, program_day_id, workout_sets(id, exercise_name, sets, reps, weight, set_number)")
        .eq("user_id", user.id)
        .order("logged_at", { ascending: false })
        .limit(HISTORY_SESSIONS);
      const ss = sessions ?? [];
      const todayYmd = localDateString(new Date(), tz());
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
      const today = todayYmd;
      const lastDay = lastProgramSession ? ds.find((d) => d.id === lastProgramSession.program_day_id) : undefined;

      const resuming = Boolean(
        lastProgramSession && lastDay && localDateString(new Date(lastProgramSession.logged_at), tz()) === today
      );
      // Streak days, minus the session being resumed (today counts via todaySessionId).
      setWorkoutDays(
        ss.filter((s) => !(resuming && s.id === lastProgramSession!.id)).map((s) => localDateString(new Date(s.logged_at), tz()))
      );
      if (resuming && lastProgramSession && lastDay) {
        // Resume today's workout.
        setTodaySessionId(lastProgramSession.id);
        // Saved sets have only a name: match each to the first card of that name on the day.
        const onDay = exs.filter((e) => e.day_id === lastDay.id);
        setTodaySets(
          (lastProgramSession.workout_sets ?? [])
            .filter((w) => w.set_number !== null)
            .map((w) => ({
              id: w.id,
              exerciseId: onDay.find((e) => e.name === w.exercise_name)?.id ?? "",
              exerciseName: w.exercise_name,
              setNumber: w.set_number!,
              reps: w.reps,
              weight: w.weight,
            }))
        );
        setDayId(lastDay.id);
      } else {
        setTodaySessionId(null);
        setTodaySets([]);
        const pos = nextTrainingPosition(
          ds.filter((d) => !d.is_rest).map((d) => d.position),
          lastDay?.position ?? null
        );
        setDayId(ds.find((d) => d.position === pos)?.id ?? ds[0]?.id ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const day = days.find((d) => d.id === dayId) ?? null;
  const dayExercises = exercises.filter((e) => e.day_id === dayId);

  async function ensureSession(): Promise<string | null> {
    if (todaySessionId) return todaySessionId;
    if (!sessionPromise.current) {
      sessionPromise.current = (async () => {
        const { data, error } = await supabase
          .from("workout_sessions")
          .insert({ user_id: userId!, logged_at: new Date().toISOString(), program_day_id: dayId })
          .select("id")
          .single();
        if (error || !data) {
          toast.error(error?.message ?? "Couldn't start the workout.");
          sessionPromise.current = null;
          return null;
        }
        setTodaySessionId(data.id);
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

  async function logSet(ex: Exercise, setNumber: number, fallback: { weight: number | null; reps: number }) {
    const k = `${ex.id}:${setNumber}`;
    const d = drafts[k];
    const repsText = d?.reps ?? String(fallback.reps);
    const weightText = d?.weight ?? (fallback.weight === null ? "" : String(fallback.weight));
    const reps = Number(repsText);
    const weight = weightText.trim() === "" ? null : Number(weightText);
    if (!Number.isInteger(reps) || reps < 1) return toast.error("Enter the reps you did.");
    if (weight !== null && (!Number.isFinite(weight) || weight < 0)) return toast.error("Weight must be a number.");
    if (!userId) return;
    setBusy(true);
    try {
      const sid = await ensureSession();
      if (!sid) return;
      const { data, error } = await supabase
        .from("workout_sets")
        .insert({ session_id: sid, exercise_name: ex.name, sets: 1, reps, weight, unit: ex.weight_unit, set_number: setNumber })
        .select("id")
        .single();
      if (error || !data) {
        toast.error(error?.message ?? "Couldn't save the set.");
        if (!todaySets.length) await dropEmptySession(sid);
        return;
      }
      const before = todaySets.filter((s) => s.exerciseName === ex.name);
      const pr = recordFor({ reps, weight }, recordsFor(ex.name, before));
      setTodaySets((t) => [...t, { id: data.id, exerciseId: ex.id, exerciseName: ex.name, setNumber, reps, weight }]);
      setRest((r) => ({ signal: r.signal + 1, seconds: ex.rest_seconds }));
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

  async function undoSet(s: TodaySet) {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("workout_sets").delete().eq("id", s.id);
      if (error) return void toast.error(error.message);
      const left = todaySets.filter((x) => x.id !== s.id);
      setTodaySets(left);
      if (!left.length && todaySessionId) await dropEmptySession(todaySessionId);
    } finally {
      setBusy(false);
    }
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
  const finished = programFinished(program);
  const started = todaySets.length > 0;
  // Today counts as soon as a set is logged.
  const streakDays = todaySessionId ? [...workoutDays, today] : workoutDays;

  return (
    <div className="space-y-3 p-4">
      <div className="supp-card space-y-1" data-tour="workout-program">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-wide text-foreground">{program.name}</h2>
          <Button type="button" size="sm" variant="ghost" onClick={() => setReplacing(true)}>
            {finished ? "Next program" : "Change program"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {finished ? `Program complete (${program.length_weeks} weeks) 🎉` : `Week ${week} of ${program.length_weeks}`}
        </p>
        <label className="flex items-center gap-2 text-sm text-foreground">
          Today:
          <select
            aria-label="Workout day"
            className="h-9 flex-1 rounded-md border border-border bg-transparent px-2 text-sm text-foreground"
            value={dayId ?? ""}
            disabled={started}
            onChange={(e) => setDayId(e.target.value)}
          >
            {days.map((d) => (
              <option key={d.id} value={d.id}>
                Day {d.position}: {d.name}
                {d.is_rest ? " (rest)" : ""}
              </option>
            ))}
          </select>
        </label>
        {day?.focus ? <p className="text-xs text-muted-foreground">{day.focus}</p> : null}
        {userId ? (
          goal === null ? (
            <WeeklyGoalPicker userId={userId} goal={goal} onChange={setGoal} />
          ) : (
            <p className="text-xs text-foreground">{streakLine(weeklyStreak(streakDays, goal, today))}</p>
          )
        ) : null}
      </div>

      <RestTimer startSignal={rest.signal} seconds={rest.seconds} />

      {day?.is_rest ? (
        <div className="supp-card text-sm text-muted-foreground">Rest day. Rest days never break your streak.</div>
      ) : null}

      {dayExercises.map((ex) => {
        const last = lastTimeSets(history, ex.name, todaySessionId);
        const sugg = suggestNext(
          {
            targetSets: ex.target_sets,
            repMin: ex.rep_min,
            repMax: ex.rep_max,
            increment: ex.increment,
            startWeight: ex.start_weight,
            setTargets: parseSetTargets(ex.set_targets),
            weightUnit: ex.weight_unit,
          },
          last
        );
        const logged = todaySets.filter((s) => s.exerciseId === ex.id);
        const count = Math.max(ex.target_sets + (extra[ex.id] ?? 0), ...logged.map((s) => s.setNumber));
        const unit = ex.weight_unit;
        return (
          <div key={ex.id} className="supp-card space-y-2">
            <ExerciseVideoLink name={ex.name} />
            <p className="text-xs text-muted-foreground">
              {exerciseSummary({
                sets: ex.target_sets,
                repMin: ex.rep_min,
                repMax: ex.rep_max,
                restSeconds: ex.rest_seconds,
                increment: ex.increment,
                weightUnit: ex.weight_unit,
                setTargets: parseSetTargets(ex.set_targets),
              })}
              {ex.notes ? ` · ${ex.notes}` : ""}
            </p>
            <p className="text-xs text-[var(--accent)]">{sugg.note}</p>
            {last.length ? (
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Last time: {last.map((s) => `${s.weight ?? "BW"}×${s.reps}`).join(", ")}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setExtra((x) => ({ ...x, [ex.id]: Math.max(x[ex.id] ?? 0, last.length - ex.target_sets) }));
                    setDrafts((d) => {
                      const next = { ...d };
                      last.forEach((s) => {
                        next[`${ex.id}:${s.setNumber}`] = { weight: s.weight === null ? "" : String(s.weight), reps: String(s.reps) };
                      });
                      return next;
                    });
                  }}
                >
                  Same as last time
                </Button>
              </div>
            ) : null}

            <div className="grid grid-cols-[2rem_1fr_1fr_auto] items-center gap-2 text-xs text-muted-foreground">
              <span>Set</span>
              <span>Weight{unit ? ` (${unit})` : ""}</span>
              <span>Reps</span>
              <span />
              {Array.from({ length: count }, (_, i) => i + 1).map((n) => {
                const done = logged.find((s) => s.setNumber === n);
                const sg = sugg.sets[n - 1] ?? sugg.sets[sugg.sets.length - 1];
                const k = `${ex.id}:${n}`;
                const d = drafts[k];
                if (done) {
                  const pr = recordFor(
                    { reps: done.reps, weight: done.weight },
                    recordsFor(
                      ex.name,
                      logged.filter((s) => todaySets.indexOf(s) < todaySets.indexOf(done))
                    )
                  );
                  return (
                    <div key={n} className="contents">
                      <span className="text-foreground">{n}</span>
                      <span className="text-base text-foreground">{done.weight ?? "BW"}</span>
                      <span className="text-base text-foreground">
                        {done.reps} {pr ? <span aria-label="Personal record">🏆</span> : null}
                      </span>
                      <button type="button" className="text-xs underline" disabled={busy} onClick={() => void undoSet(done)} aria-label={`Undo set ${n}`}>
                        Undo
                      </button>
                    </div>
                  );
                }
                return (
                  <div key={n} className="contents">
                    <span className="text-foreground">{n}</span>
                    <input
                      className={cell}
                      inputMode="decimal"
                      aria-label={`Set ${n} weight`}
                      placeholder={sg?.weight === null || sg?.weight === undefined ? "BW" : String(sg.weight)}
                      value={d?.weight ?? (sg?.weight ?? "").toString()}
                      onChange={(e) => setDrafts((x) => ({ ...x, [k]: { weight: e.target.value, reps: x[k]?.reps ?? String(sg?.targetReps ?? "") } }))}
                    />
                    <input
                      className={cell}
                      inputMode="numeric"
                      aria-label={`Set ${n} reps`}
                      value={d?.reps ?? String(sg?.targetReps ?? "")}
                      onChange={(e) =>
                        setDrafts((x) => ({
                          ...x,
                          [k]: { weight: x[k]?.weight ?? (sg?.weight ?? "").toString(), reps: e.target.value },
                        }))
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      aria-label={`Log set ${n}`}
                      onClick={() => void logSet(ex, n, { weight: sg?.weight ?? null, reps: sg?.targetReps ?? ex.rep_min })}
                    >
                      ✓
                    </Button>
                  </div>
                );
              })}
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => setExtra((x) => ({ ...x, [ex.id]: (x[ex.id] ?? 0) + 1 }))}>
              + Add set
            </Button>
          </div>
        );
      })}

      {started ? (
        <p className="text-center text-xs text-muted-foreground">
          {todaySets.length} set{todaySets.length === 1 ? "" : "s"} logged today. Everything saves as you go.
        </p>
      ) : null}
    </div>
  );
}
