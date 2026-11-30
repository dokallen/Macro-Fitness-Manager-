-- Phase 4.3: exercises with weekly options (e.g. dumbbell or barbell bench),
-- the option chosen each program week, and Coach's exercise suggestions.

-- Other versions of the exercise the user can do instead, picked per week
-- (the plan's own name is the first option).
alter table public.workout_program_exercises
  add column alternates text[] not null default '{}'
  check (coalesce(array_length(alternates, 1), 0) <= 4);

-- Which option the user did in a program week. Set when the first set is
-- logged; locked for the rest of that week.
create table public.workout_exercise_choices (
  user_id uuid not null references public.users (id) on delete cascade,
  program_exercise_id uuid not null references public.workout_program_exercises (id) on delete cascade,
  program_week integer not null check (program_week >= 1),
  choice text not null check (char_length(choice) between 1 and 80),
  created_at timestamptz not null default timezone ('utc', now()),
  primary key (program_exercise_id, program_week)
);

create index workout_exercise_choices_user_id_idx on public.workout_exercise_choices (user_id);

-- Coach's exercise picks, kept so it's asked once per exercise (or day):
-- superset partners, swaps, or exercises to add to a day.
create table public.exercise_suggestions (
  user_id uuid not null references public.users (id) on delete cascade,
  purpose text not null check (purpose in ('superset', 'swap', 'add')),
  -- The exercise (or day) the picks are for, as a simple key.
  anchor_key text not null check (char_length(anchor_key) between 1 and 200),
  -- [{ "name": string, "reason": string }]
  suggestions jsonb not null check (jsonb_typeof(suggestions) = 'array'),
  created_at timestamptz not null default timezone ('utc', now()),
  primary key (user_id, purpose, anchor_key)
);

alter table public.workout_exercise_choices enable row level security;
alter table public.exercise_suggestions enable row level security;

create policy "workout_exercise_choices_all_own"
on public.workout_exercise_choices for all to authenticated
using (user_id = auth.uid ())
with check (
  user_id = auth.uid ()
  and exists (
    select 1 from public.workout_program_exercises e
    join public.workout_program_days d on d.id = e.day_id
    join public.workout_programs p on p.id = d.program_id
    where e.id = workout_exercise_choices.program_exercise_id and p.user_id = auth.uid ()
  )
);

create policy "exercise_suggestions_all_own"
on public.exercise_suggestions for all to authenticated
using (user_id = auth.uid ())
with check (user_id = auth.uid ());
