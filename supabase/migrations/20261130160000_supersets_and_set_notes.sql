-- Phase 4.1: supersets, per-set notes, and exercises added for one workout only.

-- Exercises of a day with the same group number are done as one superset
-- (A1, B1, A2, B2, ...). Null = done on its own.
alter table public.workout_program_exercises
  add column superset_group integer check (superset_group between 1 and 30);

-- A short note on a logged set (e.g. "felt easy", "spotter").
alter table public.workout_sets
  add column notes text not null default '' check (char_length(notes) <= 200);

-- Exercises the user added to this workout only (not to the plan), each paired
-- with an exercise of the day as a superset. A list of
-- {key, name, sets, reps, weight, unit, anchor}.
alter table public.workout_sessions
  add column extra_exercises jsonb not null default '[]'::jsonb
  check (jsonb_typeof(extra_exercises) = 'array' and jsonb_array_length(extra_exercises) <= 30);
