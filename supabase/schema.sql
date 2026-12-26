-- ============================================================
-- Noise Floor Archive — Supabase Schema & Built-in Turnstile RLS
-- (Zero Edge Functions: uses Supabase Auth Anonymous Sign-Ins
--  + Supabase Dashboard Captcha Protection with Cloudflare Turnstile)
-- ============================================================

-- 1. Table storing each Cluj-Napoca map pin
create table if not exists public.pins (
    id bigint generated always as identity primary key,
    created_at timestamptz default now(),
    title text not null,
    latitude double precision not null check (latitude between 46.7250 and 46.8150),
    longitude double precision not null check (longitude between 23.5150 and 23.6750),
    audio_url text not null,
    approved boolean default false not null
);

-- 2. Enable Row Level Security
alter table public.pins enable row level security;

-- 3. Schema & table grants
grant usage on schema public to anon, authenticated;
grant select on public.pins to anon, authenticated;
revoke insert on public.pins from anon;
grant insert on public.pins to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- 4. Anyone can read ONLY approved pins on the map
drop policy if exists "Public can read approved pins" on public.pins;
create policy "Public can read approved pins"
on public.pins for select
to anon, authenticated
using (approved = true);

-- 5. ONLY Turnstile-verified (anonymous-authenticated) visitors can submit unapproved pins
drop policy if exists "Public can submit unapproved pins" on public.pins;
drop policy if exists "Verified visitors can submit unapproved pins" on public.pins;
create policy "Verified visitors can submit unapproved pins"
on public.pins for insert
to authenticated
with check (approved = false);

-- 6. ONLY Turnstile-verified (anonymous-authenticated) visitors can upload audio
drop policy if exists "Public can upload recordings" on storage.objects;
drop policy if exists "Verified visitors can upload recordings" on storage.objects;
create policy "Verified visitors can upload recordings"
on storage.objects for insert
to authenticated
with check (bucket_id = 'recordings');
