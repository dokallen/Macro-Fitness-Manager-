-- Phase 3.11: optional per-set targets in a plan, e.g. [{"reps":10,"weight":135},{"reps":8,"weight":155}].
-- Null = the exercise uses sets x rep range (as before). Row-level security is inherited from the table.
alter table public.workout_program_exercises
  add column set_targets jsonb
  check (set_targets is null or (jsonb_typeof(set_targets) = 'array' and jsonb_array_length(set_targets) between 1 and 20));
