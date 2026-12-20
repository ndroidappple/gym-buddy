-- AI apps get read-only access, as the consent screen promises (security audit, 2026-12-13,
-- finding 1). Apply only once the api/_lifter.js that reads through ai_kv is live: before that,
-- the MCP server still reads storage_kv directly with the app's token.
--
-- Supabase's OAuth access tokens "have full access to user data (same as regular session
-- tokens)"; what tells them apart is the `client_id` claim, which only tokens issued to a
-- connected app carry. GymBuddy's own sign-in never has one. So:
--   - every table: a RESTRICTIVE policy (ANDed with the own-rows ones) that refuses a token with a
--     client_id, except reads of food_entries, the one table the MCP tools read directly;
--   - every function a signed-in user can call that changes something refuses one too, above all
--     create_api_key, which would otherwise let an app mint a key that outlives revoking it.
-- A new table or function that signed-in users can write needs the same.

-- Tables an AI app has no business touching at all (storage_kv is read through ai_kv instead).
do $$
declare t text;
begin
  foreach t in array array['storage_kv', 'api_keys', 'coach_events', 'coach_memory', 'coach_messages',
                           'foods', 'google_health_synced', 'week_review_schedule'] loop
    execute format(
      'create policy "not ai apps" on public.%I as restrictive for all to authenticated
         using ((select auth.jwt() ->> %L) is null) with check ((select auth.jwt() ->> %L) is null)',
      t, 'client_id', 'client_id');
  end loop;
end $$;

-- food_entries: AI apps may read it (the food tools), never write it.
create policy "not ai apps: insert" on public.food_entries as restrictive for insert to authenticated
  with check ((select auth.jwt() ->> 'client_id') is null);
create policy "not ai apps: update" on public.food_entries as restrictive for update to authenticated
  using ((select auth.jwt() ->> 'client_id') is null) with check ((select auth.jwt() ->> 'client_id') is null);
create policy "not ai apps: delete" on public.food_entries as restrictive for delete to authenticated
  using ((select auth.jwt() ->> 'client_id') is null);

-- Functions that change something: refuse an AI app's token.
create or replace function public.create_api_key(p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  k text := 'gbk_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if auth.jwt() ->> 'client_id' is not null then raise exception 'AI apps can''t make API keys' using errcode = '42501'; end if;
  if (select count(*) from public.api_keys where user_id = auth.uid()) >= 10 then
    raise exception 'You have 10 keys. Delete one first.' using errcode = 'P0001';
  end if;
  insert into public.api_keys (user_id, name, hint, key_hash)
  values (auth.uid(), left(coalesce(nullif(trim(p_name), ''), 'AI assistant'), 60), right(k, 4), extensions.digest(k, 'sha256'));
  return k;
end $$;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if auth.jwt() ->> 'client_id' is not null then raise exception 'AI apps can''t do this' using errcode = '42501'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create or replace function public.schedule_rest_alert(p_endpoint text, p_seconds integer, p_title text, p_body text, p_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.jwt() ->> 'client_id' is not null then return false; end if;
  if not exists (select 1 from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()) then return false; end if;
  insert into public.rest_alerts (endpoint, due_at, title, body, url)
  values (p_endpoint, now() + make_interval(secs => least(greatest(p_seconds, 1), 3600)), p_title, p_body, p_url)
  on conflict (endpoint) do update set due_at = excluded.due_at, title = excluded.title, body = excluded.body, url = excluded.url;
  return true;
end $$;

create or replace function public.cancel_rest_alert(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.rest_alerts a using public.push_subscriptions s
  where a.endpoint = p_endpoint and s.endpoint = a.endpoint and s.user_id = auth.uid()
    and auth.jwt() ->> 'client_id' is null;
$$;

create or replace function public.forget_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
    and auth.jwt() ->> 'client_id' is null;
$$;
