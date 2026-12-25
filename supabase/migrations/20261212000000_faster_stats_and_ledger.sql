-- Two things that got slower the longer people used the app.
--   1. Streaks were counted a day at a time: one query per day of the streak, for every friend, every
--      time Today, People or a circle loaded. Now it's one query.
--   2. The Ledger downloaded someone's whole history (up to 5000 runs) on every visit to show 14 days.
--      my_history_since returns just the days asked for, and whether there are older ones.

-- ---------------------------------------------------------------------------
-- 1. user_stats, with the streak from a single query. Same rules as before: consecutive days ending
--    today or yesterday, each with something kept and nothing missed (moved runs don't count). A miss
--    today means no streak; nothing kept yet today starts the count from yesterday.
-- ---------------------------------------------------------------------------
create or replace function public.user_stats(p_user uuid default auth.uid()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tz text;
  today date;
  k int; m int; pct numeric; tier text; next_tier text; next_t int;
  streak int := 0;
  d date;
  clean date[];
  g date;
  missed_today boolean;
  n_commit int;
  money_cents int;
begin
  if me is null or (p_user <> me and not is_partner(me, p_user) and not shares_circle(me, p_user)) then
    raise exception 'Not allowed';
  end if;
  select timezone into tz from profiles where id = p_user;
  today := (now() at time zone tz)::date;

  select w.k, w.m into k, m from window_counts(p_user) w;
  pct := case when k + m = 0 then null else round(100.0 * k / (k + m)) end;
  -- The badge is stored (see refresh_tier) so it only changes with a moment people are told about.
  select p.tier into tier from profiles p where p.id = p_user;
  next_tier := case tier when 'Flaky' then 'Steady' when 'Steady' then 'Solid' when 'Solid' then 'Ironclad' else null end;
  next_t := case tier when 'Flaky' then 70 when 'Steady' then 85 when 'Solid' then 93 else null end;

  -- One query: every clean day (kept something, missed nothing) in the last ten years, newest first,
  -- and whether today has a miss. The streak is then the run of consecutive clean days from today if
  -- today is clean, otherwise from yesterday.
  select coalesce(array_agg(x.day order by x.day desc) filter (where x.kept > 0 and x.missed = 0), '{}'),
         coalesce(bool_or(x.day = today and x.missed > 0), false)
    into clean, missed_today
  from (
    select o.local_date as day,
           count(*) filter (where pa.result = 'kept') as kept,
           count(*) filter (where pa.result = 'missed') as missed
    from participants pa join occurrences o on o.id = pa.occurrence_id
    where pa.user_id = p_user and o.status <> 'moved'
      and o.local_date <= today and o.local_date > today - 3651
    group by o.local_date
  ) x;
  if not missed_today then
    d := case when clean[1] = today then today else today - 1 end;
    foreach g in array clean loop
      exit when g <> d;
      streak := streak + 1;
      d := d - 1;
    end loop;
  end if;

  select count(distinct o.commitment_id) into n_commit
  from participants pa join occurrences o on o.id = pa.occurrence_id
  where pa.user_id = p_user and o.local_date > today - 30;

  -- Money lost to misses this month (zero or negative), only shown to yourself.
  money_cents := 0;
  if p_user = me then
    select -coalesce(sum(s.amount_cents), 0) into money_cents
    from stakes s
    where s.payer = me and s.status = 'captured'
      and date_trunc('month', s.captured_at at time zone tz) = date_trunc('month', now() at time zone tz);
  end if;

  return jsonb_build_object(
    'kept_pct', pct, 'kept', k, 'missed', m, 'commitments', n_commit, 'streak', streak,
    'tier', tier, 'next_tier', next_tier, 'next_threshold', next_t, 'money_cents', money_cents,
    'tier_seen', case when p_user = me then (select tier_seen from profiles where id = me) end
  );
end $$;

-- ---------------------------------------------------------------------------
-- 2. The Ledger's history from a given day (null: everything, up to 5000 runs), newest first, and
--    whether anything older exists, for its "Show more" button.
-- ---------------------------------------------------------------------------
create or replace function public.my_history_since(p_since date default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(row order by (row ->> 'starts_at') desc) from (
        select jsonb_build_object(
          'occurrence_id', o.id, 'local_date', o.local_date, 'title', c.title, 'starts_at', o.starts_at,
          'status', o.status, 'result', pa.result,
          'moved_to', (select starts_at from occurrences n where n.moved_from = o.id limit 1),
          'stake', (select jsonb_build_object('id', s.id, 'amount_cents', s.amount_cents, 'status', s.status,
                      'refundable_until', s.refundable_until)
                    from stakes s where s.occurrence_id = o.id and s.payer = auth.uid() limit 1)
        ) as row
        from participants pa
        join occurrences o on o.id = pa.occurrence_id
        join commitments c on c.id = o.commitment_id
        where pa.user_id = auth.uid() and (pa.result <> 'open' or o.status = 'moved')
          and (p_since is null or o.local_date >= p_since)
        order by o.starts_at desc
        limit 5000
      ) t), '[]'::jsonb),
    'older', p_since is not null and exists (
      select 1 from participants pa join occurrences o on o.id = pa.occurrence_id
      where pa.user_id = auth.uid() and (pa.result <> 'open' or o.status = 'moved') and o.local_date < p_since)
  );
$$;
revoke execute on function public.my_history_since(date) from public, anon;
grant execute on function public.my_history_since(date) to authenticated;
