-- AI apps read the account record and weeks in review without substance data (security audit,
-- 2026-12-13, findings 1 and 5). Additive: safe to apply before the code that calls it ships.
--
-- The account record (storage_kv 'ironlog-v2') holds the substance log (`wellness`) and what the
-- lifter tracks (`prefs.wellness`); a saved week in review holds it in `facts.wellness`. The README
-- promises AI assistants never see it, but api_kv returned the whole record to an API key, and an
-- OAuth token read storage_kv directly. Now both go through ai_safe_kv, which strips it.
--
-- OAuth tokens (Claude, ChatGPT, …) read through ai_kv / ai_latest_review_key (api/_lifter.js);
-- 20261220000100_ai_apps_read_only.sql then shuts them out of storage_kv itself.

/** One allowed key's value for one lifter, substance data removed. Internal: only the functions below call it. */
create or replace function public.ai_safe_kv(p_user uuid, p_kv_key text)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when p_kv_key = 'ironlog-v2' then ((value::jsonb - 'wellness') #- '{prefs,wellness}')::text
    else (value::jsonb #- '{facts,wellness}')::text
  end
  from public.storage_kv
  where user_id = p_user and key = p_kv_key
    and (p_kv_key = 'ironlog-v2' or p_kv_key ~ '^week-review:\d{4}-\d{2}-\d{2}$');
$$;
revoke execute on function public.ai_safe_kv(uuid, text) from public, anon, authenticated;

/** API key path: same contract as before (only those keys, only the owner's row), now without substance data. */
create or replace function public.api_kv(p_key text, p_kv_key text)
returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := public.api_key_owner(p_key);
begin
  if u is null then raise exception 'bad api key' using errcode = '28000'; end if;
  return public.ai_safe_kv(u, p_kv_key);
end $$;

/** OAuth token path: the signed-in lifter's account record or a week in review, without substance data. */
create or replace function public.ai_kv(p_kv_key text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  return public.ai_safe_kv(auth.uid(), p_kv_key);
end $$;

/** OAuth token path: the key of the signed-in lifter's latest week in review, or null. */
create or replace function public.ai_latest_review_key()
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  return (select key from public.storage_kv where user_id = auth.uid() and key ~ '^week-review:\d{4}-\d{2}-\d{2}$' order by key desc limit 1);
end $$;

revoke execute on function public.ai_kv(text), public.ai_latest_review_key() from public, anon;
grant execute on function public.ai_kv(text), public.ai_latest_review_key() to authenticated;
