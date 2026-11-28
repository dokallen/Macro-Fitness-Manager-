-- Phase 3: why a program ended (finished, or replaced early with the user's reason).
-- Kept apart from description so the plan's own description is never overwritten.
alter table public.workout_programs add column end_reason text not null default '';
