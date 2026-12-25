-- Commitments get a date, and can be changed after they're made.
--   Date: a one-off has the day it happens (once_date); a repeating one has the day it starts (starts_on).
--   Editing: everything can change. More than 4 hours before it next starts, a change applies at once.
--   Closer than that it needs the partner who confirms it to approve, or one of the owner's 4 weekly
--   moves (the edit-commitment function decides; these functions do the work). Today's run keeps its
--   time, so a new time starts from the next day, and anything already under way is left as it was.

alter table public.commitments add column starts_on date; -- repeats: the first day it runs

alter table public.activity drop constraint activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'kept', 'missed', 'moved', 'new', 'msg', 'badge', 'money', 'stake_invite', 'stake_reply',
  'confirm_request', 'confirmed', 'disputed', 'duel', 'circle', 'edited', 'edit_request', 'edit_reply'));

-- Every change, applied or waiting for the partner. Applied rows that used a move count against moves_left.
create table public.commitment_edits (
  id uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.commitments on delete cascade,
  requested_by uuid not null references public.profiles on delete cascade,
  approver uuid references public.profiles on delete set null, -- set while it waits for them
  changes jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'applied', 'declined')),
  used_move boolean not null default false,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index on public.commitment_edits (approver) where status = 'pending';
create index on public.commitment_edits (requested_by, decided_at) where used_move;
alter table public.commitment_edits enable row level security;
create policy "see edits I asked for or answer" on public.commitment_edits for select
  using (auth.uid() in (requested_by, approver));

-- A repeating commitment runs from starts_on (older ones: the day they were made).
create or replace function public.ensure_occurrence(p_commitment uuid, p_date date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c commitments;
  tz text;
  s timestamptz;
  e timestamptz;
  occ uuid;
begin
  select * into c from commitments where id = p_commitment and active;
  if not found then return null; end if;
  select timezone into tz from profiles where id = c.owner;
  if cardinality(c.repeat_days) > 0 then
    if not (extract(isodow from p_date)::smallint = any (c.repeat_days)) then return null; end if;
    if p_date < coalesce(c.starts_on, (c.created_at at time zone tz)::date) then return null; end if;
  elsif c.once_date is distinct from p_date then
    return null;
  end if;
  if c.stake_kind in ('pot', 'duel') and c.stake_status = 'declined' then return null; end if;

  s := (p_date + c.start_time) at time zone tz;
  e := (p_date + c.end_time + case when c.end_time <= c.start_time then interval '1 day' else interval '0' end) at time zone tz;

  insert into occurrences (commitment_id, local_date, starts_at, ends_at)
  values (c.id, p_date, s, e)
  on conflict (commitment_id, local_date) where source = 'schedule' do nothing
  returning id into occ;

  if occ is null then
    select id into occ from occurrences where commitment_id = c.id and local_date = p_date and source = 'schedule';
    return occ;
  end if;

  insert into participants (occurrence_id, user_id) values (occ, c.owner) on conflict do nothing;
  if c.stake_kind = 'duel' and c.stake_status = 'accepted' then
    insert into participants (occurrence_id, user_id) values (occ, c.stake_partner) on conflict do nothing;
  end if;
  return occ;
end $$;

-- Title, times and dates. The p_was_* values are what an edit started from: a date or time left as it
-- was is fine even if it's now in the past.
create or replace function public.check_commitment_when(
  p_title text, p_start time, p_end time, p_repeat smallint[], p_once date, p_starts_on date, p_tz text,
  p_was_once date default null, p_was_starts_on date default null, p_was_start time default null
) returns void
language plpgsql stable set search_path = public as $$
declare today date := (now() at time zone p_tz)::date;
begin
  if char_length(trim(coalesce(p_title, ''))) = 0 then raise exception 'Say what you’re committing to.'; end if;
  if char_length(trim(p_title)) > 80 then raise exception 'Keep it under 80 characters.'; end if;
  if p_start is null or p_end is null then raise exception 'Pick a start and end time.'; end if;
  if p_start = p_end then raise exception 'Pick an end time that’s different from the start.'; end if;
  if exists (select 1 from unnest(coalesce(p_repeat, '{}')) d where d not between 1 and 7) then
    raise exception 'Pick days of the week.';
  end if;
  if cardinality(coalesce(p_repeat, '{}')) = 0 then
    if p_once is null then raise exception 'Pick a date.'; end if;
    if p_once is distinct from p_was_once or p_start is distinct from p_was_start then
      if p_once < today then raise exception 'Pick today or a later date.'; end if;
      if p_once = today and (today + p_start) at time zone p_tz <= now() then
        raise exception 'That time has already passed today. Pick a later time or another day.';
      end if;
    end if;
  elsif p_starts_on is distinct from p_was_starts_on and p_starts_on < today then
    raise exception 'Pick today or a later start date.';
  end if;
end $$;
revoke execute on function public.check_commitment_when(text, time, time, smallint[], date, date, text, date, date, time) from public, anon, authenticated;

-- Who it's shared with and what's on it (the checks create_commitment always made).
create or replace function public.check_commitment_input(
  p_me uuid, p_stake_kind text, p_stake_cents int, p_stake_partner uuid, p_verifier uuid,
  p_duel_mode text, p_duel_unit text, p_duel_side text, p_duel_terms text, p_viewers uuid[], p_circles uuid[]
) returns void
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  if coalesce(p_stake_kind, '') not in ('none', 'solo', 'pot', 'duel') then raise exception 'Pick what’s on it.'; end if;
  if p_stake_kind in ('solo', 'pot') then
    if p_stake_cents < 100 or p_stake_cents > 10000 then raise exception 'Stakes are between $1 and $100.'; end if;
    if not (select has_payment_method from profiles where id = p_me) then
      raise exception 'Add a card before putting money on it.';
    end if;
  end if;
  if p_stake_kind in ('pot', 'duel') then
    if p_stake_partner is null or not is_partner(p_me, p_stake_partner) then
      raise exception 'Pick a partner for this.';
    end if;
  end if;
  if p_stake_kind = 'solo' and (p_verifier is null or not is_partner(p_me, p_verifier)) then
    raise exception 'Pick the partner who confirms you did it.';
  end if;
  if p_stake_kind = 'duel' then
    if coalesce(p_duel_mode, '') not in ('task', 'count') then raise exception 'Pick how the duel is won.'; end if;
    if p_duel_mode = 'count' and char_length(trim(coalesce(p_duel_unit, ''))) = 0 then
      raise exception 'Say what you’re counting.';
    end if;
    if p_duel_side is not null and p_duel_side not in ('winner', 'loser') then raise exception 'Pick winner or loser.'; end if;
    if p_duel_side is not null and char_length(trim(coalesce(p_duel_terms, ''))) = 0 then
      raise exception 'Say what the % gets.', p_duel_side;
    end if;
  end if;
  foreach v in array coalesce(p_viewers, '{}') loop
    if not is_partner(p_me, v) then raise exception 'You can only share with your partners.'; end if;
  end loop;
  foreach v in array coalesce(p_circles, '{}') loop
    if not in_circle(v, p_me) then raise exception 'You can only share with circles you''re in.'; end if;
  end loop;
end $$;
revoke execute on function public.check_commitment_input(uuid, text, int, uuid, uuid, text, text, text, text, uuid[], uuid[]) from public, anon, authenticated;

-- create_commitment, now with a date: p_once for a one-off, p_starts_on for a repeating one (default today).
drop function public.create_commitment(text, time, time, smallint[], date, uuid[], text, int, uuid, uuid, text, uuid[], text, text, text);
create function public.create_commitment(
  p_title text,
  p_start time,
  p_end time,
  p_repeat smallint[],
  p_once date,
  p_viewers uuid[],
  p_stake_kind text,
  p_stake_cents int,
  p_stake_partner uuid,
  p_verifier uuid default null,
  p_duel_terms text default null,
  p_circles uuid[] default null,
  p_duel_mode text default null,
  p_duel_unit text default null,
  p_duel_side text default null,
  p_starts_on date default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  cid uuid;
  tz text;
  today date;
  v_status text;
  v_repeat smallint[] := coalesce(p_repeat, '{}');
  v_once date := case when cardinality(coalesce(p_repeat, '{}')) = 0 then p_once end;
  v_starts date;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select timezone into tz from profiles where id = me;
  today := (now() at time zone tz)::date;
  v_starts := case when cardinality(v_repeat) > 0 then coalesce(p_starts_on, today) end;
  perform check_commitment_when(p_title, p_start, p_end, v_repeat, v_once, v_starts, tz);
  perform check_commitment_input(me, p_stake_kind, p_stake_cents, p_stake_partner, p_verifier,
                                 p_duel_mode, p_duel_unit, p_duel_side, p_duel_terms, p_viewers, p_circles);

  v_status := case p_stake_kind when 'none' then 'none' when 'solo' then 'accepted' else 'awaiting' end;
  insert into commitments (owner, title, start_time, end_time, repeat_days, once_date, starts_on,
                           stake_kind, stake_cents, stake_partner, stake_status, verifier,
                           duel_mode, duel_unit, duel_side, duel_terms)
  values (me, trim(p_title), p_start, p_end, v_repeat, v_once, v_starts,
          p_stake_kind, case when p_stake_kind in ('solo', 'pot') then p_stake_cents else 0 end,
          case when p_stake_kind in ('pot', 'duel') then p_stake_partner else null end, v_status,
          case p_stake_kind when 'solo' then p_verifier when 'pot' then p_stake_partner else null end,
          case when p_stake_kind = 'duel' then p_duel_mode end,
          case when p_stake_kind = 'duel' and p_duel_mode = 'count' then lower(trim(p_duel_unit)) end,
          case when p_stake_kind = 'duel' and p_duel_side is not null then p_duel_side end,
          case when p_stake_kind = 'duel' and p_duel_side is not null then trim(p_duel_terms) end)
  returning id into cid;

  insert into commitment_viewers (commitment_id, viewer)
  select cid, x from unnest(coalesce(p_viewers, '{}')) x on conflict do nothing;
  insert into commitment_circles (commitment_id, circle_id)
  select cid, x from unnest(coalesce(p_circles, '{}')) x on conflict do nothing;
  if p_stake_kind in ('pot', 'duel') then
    insert into commitment_viewers (commitment_id, viewer) values (cid, p_stake_partner) on conflict do nothing;
  end if;
  if p_stake_kind = 'solo' then
    insert into commitment_viewers (commitment_id, viewer) values (cid, p_verifier) on conflict do nothing;
  end if;

  perform ensure_occurrence(cid, today);
  perform ensure_occurrence(cid, today + 1);

  perform notify_viewers(cid, me, 'new', 'committed to “' || trim(p_title) || '”');
  if v_status = 'awaiting' then
    insert into activity (recipient, actor, kind, commitment_id, title, body)
    values (p_stake_partner, me, 'stake_invite', cid, trim(p_title),
            case p_stake_kind when 'pot' then 'wants a ' || '$' || (p_stake_cents * 2 / 100)::text || ' pot on “' || trim(p_title) || '”'
                              else case when p_duel_mode = 'count'
                                then 'challenged you: most ' || lower(trim(p_duel_unit)) || ' wins, “' || trim(p_title) || '”'
                                else 'challenged you to a duel on “' || trim(p_title) || '”' end end);
  end if;
  return cid;
end $$;
grant execute on function public.create_commitment(text, time, time, smallint[], date, uuid[], text, int, uuid, uuid, text, uuid[], text, text, text, date) to authenticated;

-- Applies one change to a commitment. Service role only: edit-commitment has already checked who may
-- make it and when. p_edit has the full set of fields the app's form sends. Returns the runs to rebuild:
-- open, not started and nobody checked in, and only when the schedule or what's on it changed.
create or replace function public.apply_commitment_edit(
  p_commitment uuid, p_actor uuid, p_edit jsonb,
  p_approved_by uuid default null, p_used_move boolean default false, p_edit_id uuid default null
) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  c commitments;
  tz text;
  today date;
  v_title text := trim(p_edit ->> 'title');
  v_start time := (p_edit ->> 'start')::time;
  v_end time := (p_edit ->> 'end')::time;
  v_repeat smallint[] := coalesce((select array_agg(x::smallint order by x::smallint) from jsonb_array_elements_text(coalesce(p_edit -> 'repeat', '[]')) x), '{}');
  v_once date := (p_edit ->> 'once')::date;
  v_starts date := (p_edit ->> 'starts_on')::date;
  v_viewers uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_edit -> 'viewers', '[]')) x), '{}');
  v_circles uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_edit -> 'circles', '[]')) x), '{}');
  v_kind text := coalesce(p_edit ->> 'stake_kind', 'none');
  v_cents int := coalesce((p_edit ->> 'stake_cents')::int, 0);
  v_partner uuid := (p_edit ->> 'stake_partner')::uuid;
  v_verifier uuid := (p_edit ->> 'verifier')::uuid;
  v_mode text := p_edit ->> 'duel_mode';
  v_unit text := p_edit ->> 'duel_unit';
  v_side text := p_edit ->> 'duel_side';
  v_terms text := p_edit ->> 'duel_terms';
  n_cents int; n_partner uuid; n_verifier uuid; n_mode text; n_unit text; n_side text; n_terms text;
  same_stake boolean;
  same_when boolean;
  v_status text;
  rebuild uuid[];
begin
  select * into c from commitments where id = p_commitment for update;
  if not found or not c.active then raise exception 'That commitment isn’t there any more.'; end if;
  if c.owner <> p_actor then raise exception 'Only you can change your own commitment.'; end if;
  select timezone into tz from profiles where id = c.owner;
  today := (now() at time zone tz)::date;
  if cardinality(v_repeat) > 0 then
    v_once := null;
    v_starts := coalesce(v_starts, c.starts_on, today);
  else
    v_starts := null;
  end if;

  -- A one-off that's on today keeps its time; moving it is how that changes.
  if c.once_date = today and v_once = today and cardinality(v_repeat) = 0
     and (v_start, v_end) is distinct from (c.start_time, c.end_time) then
    raise exception 'It’s on today, so its time can’t change. Move it instead.';
  end if;
  perform check_commitment_when(v_title, v_start, v_end, v_repeat, v_once, v_starts, tz, c.once_date, c.starts_on, c.start_time);
  perform check_commitment_input(p_actor, v_kind, v_cents, v_partner, v_verifier, v_mode, v_unit, v_side, v_terms, v_viewers, v_circles);

  -- Stored the way create_commitment stores them, so "unchanged" compares like with like.
  n_cents := case when v_kind in ('solo', 'pot') then v_cents else 0 end;
  n_partner := case when v_kind in ('pot', 'duel') then v_partner end;
  n_verifier := case v_kind when 'solo' then v_verifier when 'pot' then v_partner end;
  n_mode := case when v_kind = 'duel' then v_mode end;
  n_unit := case when v_kind = 'duel' and v_mode = 'count' then lower(trim(v_unit)) end;
  n_side := case when v_kind = 'duel' and v_side is not null then v_side end;
  n_terms := case when v_kind = 'duel' and v_side is not null then trim(v_terms) end;
  same_stake := (v_kind, n_cents, n_partner, n_verifier, n_mode, n_unit, n_side, n_terms) is not distinct from
    (c.stake_kind, c.stake_cents,
     case when c.stake_kind in ('pot', 'duel') then c.stake_partner end,
     case when c.stake_kind in ('solo', 'pot') then c.verifier end,
     c.duel_mode, c.duel_unit, c.duel_side, c.duel_terms);
  same_when := (v_start, v_end, v_repeat, v_once, v_starts) is not distinct from
    (c.start_time, c.end_time, (select coalesce(array_agg(d order by d), '{}') from unnest(c.repeat_days) d), c.once_date, c.starts_on);

  -- A run that has started (or has a check-in) settles on the terms it began with, so those can't
  -- change under it.
  if not same_stake and exists (
    select 1 from occurrences o
    where o.commitment_id = c.id and o.status = 'open'
      and (o.starts_at <= now() or exists (select 1 from participants pa where pa.occurrence_id = o.id and pa.result <> 'open'))
  ) then
    raise exception 'One is under way or waiting to settle. Change what’s on it once that’s done.';
  end if;

  update commitments set title = v_title, start_time = v_start, end_time = v_end, repeat_days = v_repeat,
    once_date = v_once, starts_on = v_starts
  where id = c.id;
  if not same_stake then
    -- New terms are agreed again, unless the partner who has to agree is the one approving this.
    v_status := case when v_kind = 'none' then 'none'
                     when v_kind = 'solo' then 'accepted'
                     when p_approved_by = n_partner then 'accepted'
                     else 'awaiting' end;
    update commitments set stake_kind = v_kind, stake_cents = n_cents, stake_partner = n_partner, verifier = n_verifier,
      duel_mode = n_mode, duel_unit = n_unit, duel_side = n_side, duel_terms = n_terms, stake_status = v_status
    where id = c.id;
  end if;

  delete from commitment_viewers where commitment_id = c.id;
  insert into commitment_viewers (commitment_id, viewer)
  select distinct c.id, x
  from unnest(v_viewers || array[case when v_kind in ('pot', 'duel') then v_partner end,
                                 case when v_kind = 'solo' then v_verifier end]) x
  where x is not null;
  delete from commitment_circles where commitment_id = c.id;
  insert into commitment_circles (commitment_id, circle_id)
  select distinct c.id, x from unnest(v_circles) x;

  delete from commitment_edits where commitment_id = c.id and status = 'pending' and id is distinct from p_edit_id;
  if p_edit_id is null then
    insert into commitment_edits (commitment_id, requested_by, changes, status, used_move, decided_at)
    values (c.id, p_actor, p_edit, 'applied', p_used_move, now());
  else
    update commitment_edits set status = 'applied', approver = p_approved_by, used_move = p_used_move, decided_at = now()
    where id = p_edit_id;
  end if;

  perform notify_viewers(c.id, p_actor, 'edited', 'changed “' || v_title || '”');
  if not same_stake and v_status = 'awaiting' then
    insert into activity (recipient, actor, kind, commitment_id, title, body)
    values (n_partner, p_actor, 'stake_invite', c.id, v_title,
            case v_kind when 'pot' then 'wants a ' || '$' || (n_cents * 2 / 100)::text || ' pot on “' || v_title || '”'
                        else case when n_mode = 'count'
                          then 'challenged you: most ' || n_unit || ' wins, “' || v_title || '”'
                          else 'challenged you to a duel on “' || v_title || '”' end end);
  end if;

  if same_stake and same_when then return '{}'; end if;
  select coalesce(array_agg(o.id), '{}') into rebuild
  from occurrences o
  where o.commitment_id = c.id and o.status = 'open' and o.source = 'schedule' and o.starts_at > now()
    and not exists (select 1 from participants pa where pa.occurrence_id = o.id and pa.result <> 'open');
  return rebuild;
end $$;
revoke execute on function public.apply_commitment_edit(uuid, uuid, jsonb, uuid, boolean, uuid) from public, anon, authenticated;

-- Replaces the given runs with ones on the commitment's current terms. Today's keeps the time it had.
-- Service role only; edit-commitment releases their card holds first.
create or replace function public.rebuild_occurrences(p_commitment uuid, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  tz text;
  today date;
  keep_start timestamptz;
  keep_end timestamptz;
  nid uuid;
begin
  select p.timezone into tz from commitments c join profiles p on p.id = c.owner where c.id = p_commitment;
  today := (now() at time zone tz)::date;
  select starts_at, ends_at into keep_start, keep_end
  from occurrences where id = any (p_ids) and commitment_id = p_commitment and local_date = today and source = 'schedule';
  delete from occurrences where id = any (p_ids) and commitment_id = p_commitment;
  nid := ensure_occurrence(p_commitment, today);
  if nid is not null and keep_start is not null then
    update occurrences set starts_at = keep_start, ends_at = keep_end where id = nid;
  end if;
  perform ensure_occurrence(p_commitment, today + 1);
end $$;
revoke execute on function public.rebuild_occurrences(uuid, uuid[]) from public, anon, authenticated;

-- A change made with a move counts toward the 4 a week, alongside moved runs.
create or replace function public.moves_left(p_user uuid default auth.uid()) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, 4
    - (select count(*)
       from occurrences o
       join commitments c on c.id = o.commitment_id
       join profiles p on p.id = c.owner
       where c.owner = p_user
         and o.status = 'moved'
         and date_trunc('week', o.resolved_at at time zone p.timezone) = date_trunc('week', now() at time zone p.timezone))
    - (select count(*)
       from commitment_edits e
       join profiles p on p.id = e.requested_by
       where e.requested_by = p_user
         and e.used_move and e.status = 'applied'
         and date_trunc('week', e.decided_at at time zone p.timezone) = date_trunc('week', now() at time zone p.timezone))
  )::int;
$$;
