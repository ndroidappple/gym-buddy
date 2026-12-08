-- Applied to the ironlog project on 2026-12-08 (migration "coach_events").
-- One row per coach reply: how it was made, never what was said. The same fields as the
-- "coach answered" log line, kept here because Vercel's runtime logs on the Hobby plan last an hour.
-- Written by api/coach.js with the lifter's own token, so RLS ties each row to them. Kept 90 days.
--
-- Useful reads (run as the project owner, e.g. the SQL editor):
--   replies that took several steps:  select * from coach_events where steps > 1 order by created_at desc;
--   repeat filter at work:             select * from coach_events where repeats > 0 or rewrote > 0 order by created_at desc;
--   which model answered, by day:      select created_at::date, by_model, count(*) from coach_events group by 1, 2 order by 1 desc;

create table public.coach_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  mode text not null check (char_length(mode) <= 20),          -- head, crew, food, nutrition, review, walk, lift
  asked text check (char_length(asked) <= 100),                -- the model requested
  by_model text check (char_length(by_model) <= 100),          -- the model that answered (the gateway can fall back)
  status text check (status in ('rate', 'error', 'empty')),    -- null: a normal reply
  steps smallint not null default 0,
  tools jsonb not null default '[]'::jsonb check (jsonb_typeof(tools) = 'array' and pg_column_size(tools) <= 2000),  -- tool names, per step
  text jsonb not null default '[]'::jsonb check (jsonb_typeof(text) = 'array' and pg_column_size(text) <= 500),     -- did each step write text
  repeats smallint not null default 0,                         -- word-for-word repeats dropped
  rewrote smallint not null default 0,                         -- replies replaced by a reworded restatement
  routing jsonb check (routing is null or pg_column_size(routing) <= 4000)  -- the gateway's record of what it tried
);
create index coach_events_created on public.coach_events (created_at);

alter table public.coach_events enable row level security;
-- Write-only for lifters: they add their own rows and read none. The owner reads them all from SQL.
create policy "insert own rows" on public.coach_events for insert with check ((select auth.uid()) = user_id);

select cron.schedule('coach-events-cleanup', '23 4 * * *', $$delete from public.coach_events where created_at < now() - interval '90 days'$$);
