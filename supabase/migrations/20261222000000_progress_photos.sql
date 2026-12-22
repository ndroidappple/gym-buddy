-- Private cloud progress photos: a locked Storage bucket + metadata table, own-rows-only.
-- Connected AI apps (OAuth tokens carrying a `client_id` claim) are explicitly refused on both
-- the metadata table and the storage bucket — the same privacy wall as Substances.
-- Apply in Supabase SQL Editor (or `supabase db push` after migration history is reconciled).

-- 1. Private storage bucket (never public; 5 MB per-file cap; images only).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Photo metadata table (client generates id so uploads and paths stay deterministic).
create table if not exists public.progress_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  pose text not null default 'front' check (pose in ('front', 'side', 'back', 'other')),
  storage_path text not null unique check (char_length(storage_path) between 1 and 240),
  weight_lb numeric check (weight_lb is null or (weight_lb > 40 and weight_lb < 1000)),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now()
);

create index if not exists progress_photos_user_date
  on public.progress_photos (user_id, date desc, created_at desc);

-- 3. Row-level security on metadata: own rows only, path must stay in own user folder.
alter table public.progress_photos enable row level security;

create policy "select own rows" on public.progress_photos
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "insert own rows" on public.progress_photos
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and storage_path like ((select auth.uid())::text || '/%')
  );

create policy "update own rows" on public.progress_photos
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and storage_path like ((select auth.uid())::text || '/%')
  );

create policy "delete own rows" on public.progress_photos
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Connected AI apps never see or touch progress photos (matches 20261220000100_ai_apps_read_only.sql).
create policy "not ai apps" on public.progress_photos
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'client_id') is null)
  with check ((select auth.jwt() ->> 'client_id') is null);

-- 4. Storage object policies: strictly scoped to progress-photos/<own user_id>/... and never AI apps.
create policy "progress photos: select own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'client_id') is null
  );

create policy "progress photos: insert own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'client_id') is null
  );

create policy "progress photos: delete own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'progress-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'client_id') is null
  );
