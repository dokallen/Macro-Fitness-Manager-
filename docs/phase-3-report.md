# Phase 3 report — Workouts

Branch v3. Commits 5c64202, c6a42cc, 83bfdcb. Gates (lint, typecheck, 316 tests, build) pass on each. Each step reviewed by an independent subagent; all important findings fixed before commit. v2 / production untouched.

## Database (v3 Supabase `wuihixnwjbjewzprdacz`)
- `20261128160000_workout_programs.sql`: `workout_programs`, `workout_program_days`, `workout_program_exercises`, `user_exercise_videos`, `user_exercise_aliases`; `workout_sets.set_number`; `workout_sessions.program_day_id`.
- `20261128170000_workout_program_end_reason.sql`: `workout_programs.end_reason` (why it ended; `description` is never overwritten).
- RLS on every new table with own-row (or via-parent) policies. Security advisor: only the pre-existing Auth "leaked password protection" warning.

## What it does
- **Program**: upload or Coach-built → editable review (blank targets for new exercises; nothing preset) → user picks weeks (Coach suggests). Locked: replacing early needs a reason; a finished program is completed without one. Failed saves restore the previous program.
- **Today**: next training day after the last one trained (rest days skipped); pick another day before starting; resumes today's session.
- **Sets**: one `workout_sets` row per set (`sets=1`, `set_number`). Session created on the first set; removed if every set is undone.
- **Suggestion**: double progression — same weight, +1 rep, up to the top of the range; when every set hits the top, add the exercise's increment and restart at the bottom.
- **PRs**: heaviest weight, or most reps at a weight (never on the first-ever set).
- **Rest timer**: starts on each logged set with that exercise's rest; adjustable; vibrates at 0.
- **Videos**: first tap searches YouTube once (server-side key) and saves the top result for that user; same video every time. Wrong video → other results, paste a link, or search again. Plays in-app via youtube-nocookie.
- **Streak**: `profile_workout_days_per_week` (1–7, no default). Home WK STREAK = weeks + this week x/goal ("Set goal" until set). Saving a goal stores the device time zone if none is stored.
- **Coach**: sees goal/streak, program, next day, last 5 workouts (user text quoted as data); can propose the goal via `set_preference` (Apply required).
- **Workout page**: tabs "My program" / "Free log" (classic log unchanged; both stay mounted).

## Limits / known gaps
- Uploads ≤ 3 MB after the browser shrinks photos (Vercel 4.5 MB request limit).
- Plan reading has a 60 s function limit; a very large plan could time out (user sees a retry message).
- History windows: Workout page 300 sessions, Coach/Home 1000.
- `user_exercise_aliases` exists but is unused (for future name matching).
- "Search again" re-runs the same search, so the top result can repeat; other results / paste link are the reliable fix.
- Two tabs load separately: sets logged in Free log appear in My program's history after a reload.
- Push "streak" notification (`app/api/push-notify`) still uses the old 1-session/week logic — flagged to Derak, not changed.
- Coach can't edit programs or set videos yet.
- Costs: plan reading uses the Claude API (paid); video search uses the YouTube API (free quota, ~100 searches/day; saved videos don't search again).
