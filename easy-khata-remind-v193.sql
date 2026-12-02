-- Easy Khata v193 — independent auto-reminder (server side).
-- Boss order 2026-12-02: "auto reminder ko more independent intelligent
-- kro, khud hi notification jaye."
--
-- RUN THIS in the Supabase Dashboard SQL Editor, project bewx
-- (bewxefxjbvbumajflhfw — the SAME project the app uses; NOT EduNexus).
-- The app itself cannot run when closed, so the daily reminder is sent by
-- a scheduled job: Supabase pg_cron calls the Vercel function
-- /api/remind-cron once a day (08:30 PKT), and that function pushes the
-- owner about their own outstanding balances. No app open needed.
--
-- BEFORE RUNNING — two things Boss must do first:
--   1. Vercel dashboard -> Easy Khata project -> Settings ->
--      Environment Variables -> add REMIND_CRON_SECRET with a long random
--      value (any random string, e.g. 32+ characters). Redeploy after
--      adding it (Vercel redeploys automatically on the next push).
--   2. In THIS file, replace REPLACE_WITH_REMIND_CRON_SECRET below with
--      the SAME value from step 1. The secret is stored in the cron job
--      itself (only visible to database owners) — never put the Supabase
--      service-role key here.
-- If "create extension pg_cron" fails, enable pg_cron from the dashboard
-- instead: Database -> Extensions -> pg_cron -> Enable, then run only the
-- cron.schedule part again.
-- To stop the daily reminder later: select cron.unschedule('easy-khata-auto-remind');

-- ---------- 1. Server-side mirror of the in-app auto-remind toggle ----------
-- The toggle in the app drawer lives in localStorage only; the server
-- cannot see it. The app upserts one row here when the toggle changes
-- and on every logged-in boot (see syncRemindPrefToServer in app.js).
-- No row = ON (same default as the in-app toggle).
create table if not exists public.khata_remind_prefs (
  user_id uuid primary key,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.khata_remind_prefs enable row level security;
drop policy if exists "khata_remind_prefs_select_own" on public.khata_remind_prefs;
create policy "khata_remind_prefs_select_own" on public.khata_remind_prefs
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "khata_remind_prefs_upsert_own" on public.khata_remind_prefs;
create policy "khata_remind_prefs_upsert_own" on public.khata_remind_prefs
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "khata_remind_prefs_update_own" on public.khata_remind_prefs;
create policy "khata_remind_prefs_update_own" on public.khata_remind_prefs
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- 2. Per-person reminder cooldown (server side) ----------
-- One row per (owner, other person): when the server last pushed about
-- them + when they may be reminded again (1-3 random days, same cadence
-- as the in-app popup). Only the service-role key writes here, so the
-- app cannot forge its own cooldowns; owners may read their own rows.
create table if not exists public.khata_remind_log (
  user_id uuid not null,
  person_id uuid not null,
  last_sent_at timestamptz not null,
  next_due_at timestamptz not null,
  last_net_minor bigint not null default 0,
  primary key (user_id, person_id)
);
alter table public.khata_remind_log enable row level security;
drop policy if exists "khata_remind_log_select_own" on public.khata_remind_log;
create policy "khata_remind_log_select_own" on public.khata_remind_log
  for select to authenticated using (user_id = auth.uid());

-- ---------- 3. Daily schedule: 08:30 PKT (03:30 UTC) ----------
-- Morning, not night: the reminder is waiting when the owner wakes up.
-- pg_net is pre-enabled on Supabase; pg_cron needs enabling once.
create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'easy-khata-auto-remind',
  '30 3 * * *',
  $$
  select net.http_post(
    url := 'https://easy-khata-asad2327s-projects.vercel.app/api/remind-cron',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'REPLACE_WITH_REMIND_CRON_SECRET'),
    body := '{}'::jsonb
  );
  $$
);
