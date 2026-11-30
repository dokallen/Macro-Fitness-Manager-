-- Phase 4.2: reading a plan runs in the background. The result waits here
-- until the user reviews and saves it, so a sleeping phone or leaving the
-- page doesn't lose it. One row per read; a new read replaces the old ones.
create table public.workout_program_reads (
  id uuid primary key default gen_random_uuid (),
  user_id uuid not null references public.users (id) on delete cascade,
  mode text not null check (mode in ('upload', 'coach')),
  status text not null default 'reading' check (status in ('reading', 'ready', 'failed')),
  -- The plan as read (a program draft), once ready.
  draft jsonb,
  -- What went wrong, in plain words, if it failed.
  error text not null default '',
  -- How long the reading took, to see what's slow.
  duration_ms integer check (duration_ms >= 0),
  created_at timestamptz not null default timezone ('utc', now()),
  updated_at timestamptz not null default timezone ('utc', now())
);

create index workout_program_reads_user_id_idx on public.workout_program_reads (user_id, created_at desc);

alter table public.workout_program_reads enable row level security;

create policy "workout_program_reads_all_own"
on public.workout_program_reads for all to authenticated
using (user_id = auth.uid ())
with check (user_id = auth.uid ());
