-- Phase 4.4: cardio days in a program, and cardio logged from them.

-- A program day can be a cardio day: what the plan says to do, in parts
-- (e.g. Core, Cardio), each with one or more options (e.g. "1 hr low
-- intensity" or "45 min HIIT"). Null = a strength (or rest) day.
-- Shape: { "parts": [{ "name": text, "options": [{ "label": text, "minutes": int|null }] }] }
alter table public.workout_program_days
  add column cardio jsonb
  check (cardio is null or (jsonb_typeof(cardio) = 'object' and jsonb_typeof(cardio -> 'parts') = 'array'));

-- Cardio logged from a program's cardio day: which day, which part and which
-- option, so next week starts from what was done.
alter table public.cardio_sessions
  add column program_day_id uuid references public.workout_program_days (id) on delete set null,
  add column plan_part text check (plan_part is null or char_length(plan_part) <= 60),
  add column plan_option text check (plan_option is null or char_length(plan_option) <= 80);

create index cardio_sessions_program_day_id_idx on public.cardio_sessions (program_day_id);

-- Coach's picks also cover the parts of a cardio day.
alter table public.exercise_suggestions drop constraint exercise_suggestions_purpose_check;
alter table public.exercise_suggestions
  add constraint exercise_suggestions_purpose_check check (purpose in ('superset', 'swap', 'add', 'cardio'));

-- YouTube searches for follow-along workouts, kept a few days so the same
-- search doesn't spend the daily YouTube quota again.
create table public.video_search_cache (
  user_id uuid not null references public.users (id) on delete cascade,
  query_key text not null check (char_length(query_key) between 1 and 300),
  -- [{ "videoId", "title", "channel", "minutes" }]
  results jsonb not null check (jsonb_typeof(results) = 'array'),
  created_at timestamptz not null default timezone ('utc', now()),
  primary key (user_id, query_key)
);

alter table public.video_search_cache enable row level security;

create policy "video_search_cache_all_own"
on public.video_search_cache for all to authenticated
using (user_id = auth.uid ())
with check (user_id = auth.uid ());
