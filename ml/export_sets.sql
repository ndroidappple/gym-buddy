-- Every weight x reps set you've logged in GymBuddy, one row per set, for the ML notebook.
--
-- How to run it:
--   1. Supabase dashboard -> the ironlog project -> SQL Editor -> New query.
--   2. Paste this whole file and put your sign-in email on the line marked EMAIL.
--   3. Run, then "Download CSV" under the results. Save it as sets.csv.
--
-- Read-only: it only selects. Workouts imported from your watch (no sets) and cardio are left out.
--
-- How the data is stored: your whole log is one JSON document (storage_kv, key 'ironlog-v2').
-- Each session has `sets`: { "Lift name": [ { w, r, t, ... }, ... ] }, and newer ones have `order`
-- (the lifts in the order you did them). The lateral joins below unpack that JSON into rows,
-- like json_normalize / explode in pandas.

with me as (
  select id from auth.users
  where email = 'you@example.com'                                   -- EMAIL: your sign-in email
),
account as (
  select kv.value::jsonb as a
  from public.storage_kv kv
  join me on me.id = kv.user_id
  where kv.key = 'ironlog-v2'
),
sessions as (
  select a, s.value as s
  from account
  cross join lateral jsonb_array_elements(a -> 'sessions') as s(value)
  where not (s.value ? 'ext')                                       -- watch workouts have no sets
)
select
  s ->> 'id'                                                        as session_id,
  (s ->> 'date')::date                                              as date,
  coalesce(a -> 'program' -> (s ->> 'day') ->> 'name', s ->> 'day') as workout,
  (s ->> 'startedAt')::bigint                                       as started_at_ms,
  lift.key                                                          as lift,
  -- Where the lift sat in the saved order (1 = done first), when the session saved one.
  (select o.idx
     from jsonb_array_elements(case when jsonb_typeof(s -> 'order') = 'array' then s -> 'order' else '[]'::jsonb end)
          with ordinality as o(v, idx)
    where o.v ->> 'n' = lift.key
    limit 1)                                                        as order_position,
  st.idx                                                            as set_number,
  (st.v ->> 'w')::numeric                                           as weight,
  (st.v ->> 'r')::numeric                                           as reps,
  (st.v ->> 't')::bigint                                            as logged_at_ms,   -- when the set was marked done (ms since 1970)
  (st.v ->> 'hr')::int                                              as peak_hr          -- from your watch, when connected
from sessions
cross join lateral jsonb_each(s -> 'sets') as lift(key, value)
cross join lateral jsonb_array_elements(lift.value) with ordinality as st(v, idx)
where st.v ? 'r'                                                    -- weight x reps (cardio sets have minutes instead)
order by date, logged_at_ms nulls last, order_position nulls last, lift, set_number;
