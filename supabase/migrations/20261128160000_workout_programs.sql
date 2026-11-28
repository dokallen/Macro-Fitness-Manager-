-- Phase 3: workout programs, per-set logging, exercise videos.

-- A program: a plan the user follows for a set number of weeks.
create table public.workout_programs (
  id uuid primary key default gen_random_uuid (),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null,
  description text not null default '',
  -- How the plan arrived: upload (photo/PDF/text), coach, or manual.
  source text not null check (source in ('upload', 'coach', 'manual')),
  start_date date not null,
  length_weeks integer not null check (length_weeks between 1 and 52),
  -- Only one active program per user (partial unique index below).
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  -- How to progress, in plain words (shown to the user and the Coach).
  progression_note text not null default '',
  created_at timestamptz not null default timezone ('utc', now()),
  updated_at timestamptz not null default timezone ('utc', now())
);

create index workout_programs_user_id_idx on public.workout_programs (user_id);
create unique index workout_programs_one_active_idx
  on public.workout_programs (user_id) where status = 'active';

-- The program's days in order (rest days included).
create table public.workout_program_days (
  id uuid primary key default gen_random_uuid (),
  program_id uuid not null references public.workout_programs (id) on delete cascade,
  position integer not null check (position >= 1),
  name text not null,
  focus text not null default '',
  is_rest boolean not null default false,
  unique (program_id, position)
);

create index workout_program_days_program_id_idx on public.workout_program_days (program_id);

-- Exercises of a day, in order, with targets and the progression rule.
create table public.workout_program_exercises (
  id uuid primary key default gen_random_uuid (),
  day_id uuid not null references public.workout_program_days (id) on delete cascade,
  position integer not null check (position >= 1),
  name text not null,
  target_sets integer not null check (target_sets between 1 and 20),
  -- Rep range for double progression; equal for a fixed rep target.
  rep_min integer not null check (rep_min between 1 and 100),
  rep_max integer not null check (rep_max between 1 and 100),
  rest_seconds integer check (rest_seconds between 0 and 1800),
  -- Weight to add when every set reaches rep_max; null = no weight (e.g. bodyweight).
  increment numeric check (increment > 0),
  -- Starting weight when there is no history; null = find it in the first session.
  start_weight numeric check (start_weight >= 0),
  weight_unit text not null default '',
  notes text not null default '',
  unique (day_id, position),
  check (rep_min <= rep_max)
);

create index workout_program_exercises_day_id_idx on public.workout_program_exercises (day_id);

-- Per-set logging: one row per set (sets = 1, set_number = 1..n).
-- Older rows keep set_number null and their own sets count.
alter table public.workout_sets add column set_number integer check (set_number >= 1);

-- Which program day a session followed (null for free logging).
alter table public.workout_sessions
  add column program_day_id uuid references public.workout_program_days (id) on delete set null;

-- The video linked to an exercise, per user, so it is the same every time.
create table public.user_exercise_videos (
  user_id uuid not null references public.users (id) on delete cascade,
  -- Standard exercise name (e.g. "Dumbbell Bench Press").
  canonical_name text not null,
  youtube_video_id text not null check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null default '',
  channel text not null default '',
  -- Other search results to offer when the user says "wrong video".
  candidates jsonb not null default '[]'::jsonb,
  source text not null check (source in ('search', 'user', 'coach')),
  updated_at timestamptz not null default timezone ('utc', now()),
  primary key (user_id, canonical_name)
);

-- Exercise name as the user wrote it → standard name (so variants share a video).
create table public.user_exercise_aliases (
  user_id uuid not null references public.users (id) on delete cascade,
  alias text not null,
  canonical_name text not null,
  primary key (user_id, alias)
);

alter table public.workout_programs enable row level security;
alter table public.workout_program_days enable row level security;
alter table public.workout_program_exercises enable row level security;
alter table public.user_exercise_videos enable row level security;
alter table public.user_exercise_aliases enable row level security;

create policy "workout_programs_all_own"
on public.workout_programs for all to authenticated
using (user_id = auth.uid ())
with check (user_id = auth.uid ());

create policy "workout_program_days_all_via_program"
on public.workout_program_days for all to authenticated
using (
  exists (
    select 1 from public.workout_programs p
    where p.id = workout_program_days.program_id and p.user_id = auth.uid ()
  )
)
with check (
  exists (
    select 1 from public.workout_programs p
    where p.id = workout_program_days.program_id and p.user_id = auth.uid ()
  )
);

create policy "workout_program_exercises_all_via_day"
on public.workout_program_exercises for all to authenticated
using (
  exists (
    select 1 from public.workout_program_days d
    join public.workout_programs p on p.id = d.program_id
    where d.id = workout_program_exercises.day_id and p.user_id = auth.uid ()
  )
)
with check (
  exists (
    select 1 from public.workout_program_days d
    join public.workout_programs p on p.id = d.program_id
    where d.id = workout_program_exercises.day_id and p.user_id = auth.uid ()
  )
);

create policy "user_exercise_videos_all_own"
on public.user_exercise_videos for all to authenticated
using (user_id = auth.uid ())
with check (user_id = auth.uid ());

create policy "user_exercise_aliases_all_own"
on public.user_exercise_aliases for all to authenticated
using (user_id = auth.uid ())
with check (user_id = auth.uid ());
