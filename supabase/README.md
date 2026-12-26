# Noise Floor Archive — Supabase + Cloudflare Turnstile Setup (No Edge Functions)

Bot protection uses **Supabase's built-in Cloudflare Turnstile** integration together with **Anonymous Sign-Ins** — no Edge Functions and no CLI required.

## 1. Create a Cloudflare Turnstile widget
1. Go to [dash.cloudflare.com](https://dash.cloudflare.com) → **Turnstile** → **Add widget**.
2. Add hostnames: `stanciulescuandrei.github.io` (and `localhost` if testing locally).
3. Copy your **Site Key** (public) and **Secret Key** (private).

## 2. Enable Anonymous Sign-Ins + Turnstile in Supabase Dashboard
1. Open your project in [supabase.com/dashboard](https://supabase.com/dashboard).
2. Go to **Authentication → Sign In / Providers** → enable **Allow anonymous sign-ins**.
3. Go to **Authentication → Attack Protection** (or **Bot and Abuse Protection**) → enable **Captcha protection** → select **Cloudflare Turnstile** → paste your Cloudflare **Secret Key** → **Save**.

## 3. Update RLS policies in SQL Editor
Run [`schema.sql`](./schema.sql) (or the policy block below) in **SQL Editor** so only Turnstile-verified (`authenticated`) visitors can upload audio or insert pins:

```sql
grant usage on schema public to anon, authenticated;
grant select on public.pins to anon, authenticated;
revoke insert on public.pins from anon;
grant insert on public.pins to authenticated;
grant usage, select on all sequences in schema public to authenticated;

drop policy if exists "Public can read approved pins" on public.pins;
create policy "Public can read approved pins"
on public.pins for select
to anon, authenticated
using (approved = true);

drop policy if exists "Public can submit unapproved pins" on public.pins;
drop policy if exists "Verified visitors can submit unapproved pins" on public.pins;
create policy "Verified visitors can submit unapproved pins"
on public.pins for insert
to authenticated
with check (approved = false);

drop policy if exists "Public can upload recordings" on storage.objects;
drop policy if exists "Verified visitors can upload recordings" on storage.objects;
create policy "Verified visitors can upload recordings"
on storage.objects for insert
to authenticated
with check (bucket_id = 'recordings');
```

Also in **Storage → `recordings` → Configuration**:
- Keep the bucket **Public** (for audio playback).
- Set **File size limit** to `5 MB`.
- Set **Allowed MIME types** to `audio/mpeg, audio/wav, audio/ogg, audio/webm, audio/mp4, audio/flac`.

## 4. Paste your Cloudflare Site Key into the website
Open [`../js/noise-floor/config.js`](../js/noise-floor/config.js) and set:

```js
turnstile: {
    siteKey: 'YOUR_CLOUDFLARE_SITE_KEY',
    useSupabaseAnonymousAuth: true,
    gateMapLoad: false,
    theme: 'light',
    action: 'noise_floor_access'
}
```
