-- Two things:
--   1. Circle weeks, for the Ledger: how each member did this week on what they shared with the circle,
--      and the words last week's leader (best kept %, ties to more kept) sets for everyone this week.
--   2. Notification settings: reminders, messages and friends' activity can each be turned off.

-- ---------------------------------------------------------------------------
-- 1. Circle weeks
-- ---------------------------------------------------------------------------
create table public.circle_words (
  circle_id uuid not null references public.circles on delete cascade,
  week date not null, -- the Monday this week starts
  author uuid not null references public.profiles on delete cascade,
  words text not null check (char_length(words) between 1 and 80),
  updated_at timestamptz not null default now(),
  primary key (circle_id, week)
);
alter table public.circle_words enable row level security;
create policy "circle members see the words" on public.circle_words for select
  using (in_circle(circle_id, auth.uid()));
-- Reads only; set_circle_words does the writing.
grant select on public.circle_words to authenticated;
grant all on public.circle_words to service_role;

-- A circle's week runs Monday to Sunday by its creator's clock. p_back = 1 is last week.
create or replace function public.circle_week(p_circle uuid, p_back int default 0) returns date
language sql stable security definer set search_path = public as $$
  select date_trunc('week', now() at time zone coalesce(p.timezone, 'UTC'))::date - 7 * p_back
  from circles c join profiles p on p.id = c.owner
  where c.id = p_circle;
$$;

-- Each member's kept and missed that week, counting only commitments they shared with the circle.
create or replace function public.circle_tally(p_circle uuid, p_week date)
returns table (user_id uuid, kept int, missed int)
language sql stable security definer set search_path = public as $$
  select m.user_id,
         (count(*) filter (where pa.result = 'kept'))::int,
         (count(*) filter (where pa.result = 'missed'))::int
  from circle_members m
  left join commitments c on c.owner = m.user_id
    and exists (select 1 from commitment_circles cc where cc.commitment_id = c.id and cc.circle_id = p_circle)
  left join occurrences o on o.commitment_id = c.id and o.status <> 'moved'
    and o.local_date >= p_week and o.local_date < p_week + 7
  left join participants pa on pa.occurrence_id = o.id and pa.user_id = m.user_id
  where m.circle_id = p_circle
  group by m.user_id;
$$;

-- Who led the week starting p_week: best kept %, then most kept. Nobody if nothing was kept.
create or replace function public.circle_leader(p_circle uuid, p_week date) returns uuid
language sql stable security definer set search_path = public as $$
  select t.user_id from circle_tally(p_circle, p_week) t
  where t.kept > 0
  order by t.kept::numeric / (t.kept + t.missed) desc, t.kept desc, t.user_id
  limit 1;
$$;

-- Every circle I'm in: this week's tally per member (best first), last week's leader, and the words.
create or replace function public.circle_weeks() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(s.x order by s.x ->> 'name'), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', ci.id,
      'name', ci.name,
      'week', w.this_week,
      'members', (
        select jsonb_agg(jsonb_build_object(
            'id', t.user_id, 'display_name', p.display_name, 'tone', p.tone, 'kept', t.kept, 'missed', t.missed)
          order by case when t.kept + t.missed = 0 then -1 else t.kept::numeric / (t.kept + t.missed) end desc,
                   t.kept desc, p.display_name)
        from circle_tally(ci.id, w.this_week) t join profiles p on p.id = t.user_id),
      'leader', (select jsonb_build_object('id', p.id, 'display_name', p.display_name, 'tone', p.tone)
                 from profiles p where p.id = w.leader),
      'words', cw.words,
      'can_write', coalesce(w.leader = auth.uid(), false)
    ) as x
    from circles ci
    cross join lateral (
      select circle_week(ci.id) as this_week, circle_leader(ci.id, circle_week(ci.id, 1)) as leader
    ) w
    left join circle_words cw on cw.circle_id = ci.id and cw.week = w.this_week
    where in_circle(ci.id, auth.uid())
  ) s;
$$;

-- Last week's leader sets (or, with empty words, clears) this week's words.
create or replace function public.set_circle_words(p_circle uuid, p_words text) returns void
language plpgsql security definer set search_path = public as $$
declare
  w date := circle_week(p_circle);
  b text := trim(coalesce(p_words, ''));
begin
  if not in_circle(p_circle, auth.uid()) then raise exception 'You’re not in this circle any more.'; end if;
  if circle_leader(p_circle, w - 7) is distinct from auth.uid() then
    raise exception 'Only last week’s leader can set this week’s words.';
  end if;
  if char_length(b) = 0 then
    delete from circle_words where circle_id = p_circle and week = w;
    return;
  end if;
  if char_length(b) > 80 then raise exception 'Keep it under 80 characters.'; end if;
  insert into circle_words (circle_id, week, author, words) values (p_circle, w, auth.uid(), b)
  on conflict (circle_id, week) do update set words = excluded.words, author = excluded.author, updated_at = now();
end $$;

-- The helpers would show any circle's numbers to anyone, so only the two functions above are callable.
revoke execute on function public.circle_week(uuid, int), public.circle_tally(uuid, date), public.circle_leader(uuid, date)
  from public, anon, authenticated;
revoke execute on function public.circle_weeks(), public.set_circle_words(uuid, text) from public, anon;
grant execute on function public.circle_weeks(), public.set_circle_words(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Notification settings
-- ---------------------------------------------------------------------------
-- {"reminders": false, "messages": false, "activity": false}; a missing key means on.
-- Money, confirmations, invites and change requests always come through.
alter table public.profiles
  add column notify jsonb not null default '{}'::jsonb check (jsonb_typeof(notify) = 'object');
grant select (notify), update (notify) on public.profiles to authenticated;
