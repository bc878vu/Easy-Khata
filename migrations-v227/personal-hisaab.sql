-- Easy Khata v227: Mera Personal Hisaab database save (Boss order 21 Dec 2026).
-- Boss: Supabase dashboard -> SQL Editor -> ye poora text paste karein -> Run.
-- Idempotent hai — dobara run karne se kuch kharab nahi hota.
-- Privacy: har user ki sirf apni aik row (owner_id = auth.uid()), RLS on.
-- Personal data khata_profiles mein NAHI rakha gaya (us ki select policy
-- sab ko dikhati hai) — ye alag private table hai.
-- App is SQL se pehle bhi chalta hai (phone par save); SQL run hote hi
-- personal hisaab khud database se sync hona shuru ho jayega.
create table if not exists public.khata_personal_hisaab (
  owner_id uuid primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.khata_personal_hisaab enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'khata_personal_hisaab'
      and policyname = 'khata_personal_hisaab_own'
  ) then
    create policy khata_personal_hisaab_own on public.khata_personal_hisaab
      for all to authenticated
      using (auth.uid() = owner_id)
      with check (auth.uid() = owner_id);
  end if;
end $$;

grant select, insert, update, delete on public.khata_personal_hisaab to authenticated;
