-- Ending a commitment, leaving a pot or duel, and closing the gaps around card holds.

-- ---------------------------------------------------------------------------
-- 1. Who can read and change what
-- ---------------------------------------------------------------------------
-- Anyone who could see a commitment could read its stakes: Stripe ids, and why a card was declined.
drop policy "see stakes" on public.stakes;
create policy "see my stakes" on public.stakes for select using (payer = auth.uid());

-- The app changes commitments through edit-commitment, which keeps to the 4-hour rule. Writing to the
-- table directly skipped it.
revoke update (title, active) on public.commitments from authenticated;
drop policy "edit my commitments" on public.commitments;

-- ---------------------------------------------------------------------------
-- 2. What cron has to work on, soonest first. Only runs that need something, so a big day can't
--    push the ones that do past the limit.
-- ---------------------------------------------------------------------------
-- Runs starting within 24 hours where someone who puts money in has no hold yet, or has one that was
-- interrupted (pending for 5 minutes). After 23 hours Stripe may have forgotten the request, and asking
-- again could hold the money twice, so those are left alone.
create function public.runs_to_hold(p_user uuid default null) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(t.id order by t.starts_at, t.id), '{}') from (
  select o.id, o.starts_at
  from occurrences o join commitments c on c.id = o.commitment_id
  where o.status = 'open' and o.starts_at < now() + interval '24 hours' and o.ends_at > now()
    and (c.stake_kind = 'solo' or (c.stake_kind = 'pot' and c.stake_status = 'accepted'))
    and (p_user is null or p_user in (c.owner, c.stake_partner))
    and exists (
      select 1 from unnest(array[c.owner, case when c.stake_kind = 'pot' then c.stake_partner end]) as who(uid)
      where who.uid is not null and not exists (
        select 1 from stakes s where s.occurrence_id = o.id and s.payer = who.uid
          and not (s.status = 'pending' and s.created_at < now() - interval '5 minutes'
                   and s.created_at > now() - interval '23 hours')))
  order by o.starts_at, o.id
  limit 500) t;
$$;

-- Runs whose check-in has closed, except those only waiting for someone to confirm.
create function public.runs_to_close() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(t.id order by t.ends_at, t.id), '{}') from (
  select o.id, o.ends_at from occurrences o
  where o.status = 'open' and o.ends_at <= now() - interval '1 hour'
    and exists (select 1 from participants pa where pa.occurrence_id = o.id)
    and (exists (select 1 from participants pa where pa.occurrence_id = o.id and pa.result = 'open')
      or not exists (select 1 from participants pa where pa.occurrence_id = o.id and pa.result = 'claimed'))
  order by o.ends_at, o.id
  limit 500) t;
$$;

-- ---------------------------------------------------------------------------
-- 3. Moving a run can't outlast the hold on it
-- ---------------------------------------------------------------------------
-- The latest a run can end and still be charged for. Visa keeps a hold we place for 4 days 18 hours
-- (other cards 7 days); a result can come 25 hours after the end (an hour to check in, a day to
-- confirm), and an hour is left for cron. Null when nothing is held.
create function public.hold_covers_until(p_occurrence uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select min(created_at) + interval '3 days 16 hours'
  from stakes where occurrence_id = p_occurrence and status in ('pending', 'held');
$$;

create or replace function public.move_occurrence(p_occurrence uuid, p_new_start timestamptz, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  o occurrences;
  c commitments;
  dur interval;
  new_id uuid;
  tz text;
begin
  select * into o from occurrences where id = p_occurrence for update;
  if not found then raise exception 'Not found'; end if;
  select * into c from commitments where id = o.commitment_id;
  if c.owner <> me then raise exception 'Only you can move your own commitment.'; end if;
  if c.stake_kind = 'duel' then raise exception 'Duels can''t be moved. You both agreed to the time.'; end if;
  if o.status <> 'open' then raise exception 'This one is already settled.'; end if;
  if now() > o.ends_at then raise exception 'It has already ended. Moves have to happen before the end time.'; end if;
  if moves_left(me) <= 0 then raise exception 'You''ve used all 4 moves this week.'; end if;
  if p_new_start <= now() then raise exception 'Pick a time in the future.'; end if;
  if p_new_start > now() + interval '3 days' then raise exception 'Move it to within the next 3 days.'; end if;

  dur := o.ends_at - o.starts_at;
  if p_new_start + dur > hold_covers_until(o.id) then
    raise exception 'The hold on your card runs out before then. Pick an earlier time.';
  end if;

  select timezone into tz from profiles where id = me;
  insert into occurrences (commitment_id, local_date, starts_at, ends_at, source, moved_from)
  values (c.id, (p_new_start at time zone tz)::date, p_new_start, p_new_start + dur, 'move', o.id)
  returning id into new_id;
  insert into participants (occurrence_id, user_id) values (new_id, me);
  update occurrences set status = 'moved', resolved_at = now() where id = o.id;
  update participants set note = p_note where occurrence_id = o.id and user_id = me;
  -- Holds follow the commitment to its new time.
  update stakes set occurrence_id = new_id where occurrence_id = o.id and status in ('pending', 'held');

  perform notify_viewers(c.id, me, 'moved', 'moved “' || c.title || '”', new_id, p_note);
  return new_id;
end $$;

-- As before, plus move_until (the latest it can be moved to, for the picker), and only your own stake.
create or replace function public.occurrence_detail(p_occurrence uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  o occurrences;
  c commitments;
begin
  select * into o from occurrences where id = p_occurrence;
  if not found then return null; end if;
  if not can_see_commitment(o.commitment_id, auth.uid()) then raise exception 'Not allowed'; end if;
  select * into c from commitments where id = o.commitment_id;
  return jsonb_build_object(
    'occurrence', to_jsonb(o),
    'commitment', to_jsonb(c),
    'owner_name', (select display_name from profiles where id = c.owner),
    'partner_name', (select display_name from profiles where id = c.stake_partner),
    'verifier_name', (select display_name from profiles where id = coalesce(c.verifier, c.stake_partner)),
    'participants', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', pa.user_id, 'name', p.display_name, 'result', pa.result, 'note', pa.note, 'checked_at', pa.checked_at,
        'count', pa.count,
        'confirmed_by', pa.confirmed_by, 'confirmed_at', pa.confirmed_at, 'disputed', pa.disputed))
      from participants pa join profiles p on p.id = pa.user_id where pa.occurrence_id = o.id), '[]'::jsonb),
    'viewers', coalesce((select jsonb_agg(p.display_name) from commitment_viewers cv join profiles p on p.id = cv.viewer
      where cv.commitment_id = c.id and cv.viewer <> c.owner), '[]'::jsonb),
    'circles', coalesce((select jsonb_agg(jsonb_build_object('id', ci.id, 'name', ci.name) order by ci.name)
      from commitment_circles cc join circles ci on ci.id = cc.circle_id where cc.commitment_id = c.id), '[]'::jsonb),
    'stakes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'payer', s.payer, 'amount_cents', s.amount_cents, 'status', s.status,
        'refundable_until', s.refundable_until))
      from stakes s where s.occurrence_id = o.id and s.payer = auth.uid()), '[]'::jsonb),
    'moves_left', moves_left(c.owner),
    'move_until', least(now() + interval '3 days', hold_covers_until(o.id) - (o.ends_at - o.starts_at))
  );
end $$;

-- ---------------------------------------------------------------------------
-- 4. Ending a commitment, and leaving someone's pot or duel
--    Anything under way, starting within 4 hours, already checked in or moved still counts, as with
--    edits: otherwise ending it would be a way out of a miss.
-- ---------------------------------------------------------------------------
create function public.runs_not_locked(p_commitment uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(o.id), '{}') from occurrences o
  where o.commitment_id = p_commitment and o.status = 'open' and o.source = 'schedule'
    and o.starts_at > now() + interval '4 hours'
    and not exists (select 1 from participants pa where pa.occurrence_id = o.id and pa.result <> 'open');
$$;

-- Both return the runs whose holds were queued for release (deleting a held stake queues it).
create function public.end_commitment(p_commitment uuid, p_owner uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  c commitments;
  ids uuid[];
begin
  select * into c from commitments where id = p_commitment for update;
  if not found or not c.active or c.owner <> p_owner then
    raise exception 'That commitment isn’t there any more.';
  end if;
  perform notify_viewers(c.id, p_owner, 'edited', 'ended “' || c.title || '”');
  update commitments set active = false where id = c.id;
  delete from commitment_edits where commitment_id = c.id and status = 'pending';
  ids := runs_not_locked(c.id);
  delete from occurrences where id = any (ids);
  return ids;
end $$;

-- Takes the other person, and whatever was on it, off a commitment from here on. The old one ends,
-- keeping the runs that still count, so they settle (and can be corrected) on the terms they began
-- with. The owner carries on with a copy that has nothing on it.
create function public.split_commitment(p_commitment uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  c commitments;
  ids uuid[];
  today date;
  nid uuid;
begin
  select * into c from commitments where id = p_commitment for update;
  if not found or not c.active then return '{}'; end if;
  ids := runs_not_locked(c.id);
  update commitments set active = false where id = c.id;
  delete from commitment_edits where commitment_id = c.id and status = 'pending';

  -- A one-off whose only run stays behind (or is over) has nothing to carry on.
  if cardinality(c.repeat_days) = 0 and cardinality(ids) = 0
     and exists (select 1 from occurrences where commitment_id = c.id) then
    return ids;
  end if;

  select (now() at time zone p.timezone)::date into today from profiles p where p.id = c.owner;
  insert into commitments (owner, title, start_time, end_time, repeat_days, once_date, starts_on)
  values (c.owner, c.title, c.start_time, c.end_time, c.repeat_days, c.once_date,
          case when cardinality(c.repeat_days) > 0 then
            -- After the last day that stays behind, so no day runs twice.
            greatest(today, c.starts_on, (select max(local_date) + 1 from occurrences
              where commitment_id = c.id and source = 'schedule' and not (id = any (ids)))) end)
  returning id into nid;
  insert into commitment_viewers (commitment_id, viewer) select nid, viewer from commitment_viewers where commitment_id = c.id;
  insert into commitment_circles (commitment_id, circle_id) select nid, circle_id from commitment_circles where commitment_id = c.id;
  delete from stakes where occurrence_id = any (ids);
  delete from participants where occurrence_id = any (ids) and user_id <> c.owner;
  update occurrences set commitment_id = nid where id = any (ids);
  return ids;
end $$;

create function public.leave_commitment(p_commitment uuid, p_user uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare c commitments;
begin
  select * into c from commitments where id = p_commitment for update;
  if not found or not c.active or c.stake_partner is distinct from p_user or c.stake_status <> 'accepted'
     or c.stake_kind not in ('pot', 'duel') then
    raise exception 'You’re not in this one any more.';
  end if;
  insert into activity (recipient, actor, kind, commitment_id, title, body)
  values (c.owner, p_user, 'stake_reply', c.id, c.title, 'left your ' || c.stake_kind || ' on “' || c.title || '”');
  return split_commitment(c.id);
end $$;

-- Ending a friendship also takes each of you off the other's money and duels.
create or replace function public.on_partnership_end() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
  other text;
begin
  -- When an account is deleted its friendships go too; delete-account has already done this part.
  if exists (select 1 from profiles where id = old.user_a) and exists (select 1 from profiles where id = old.user_b) then
    for r in
      select * from commitments
      where active and owner in (old.user_a, old.user_b) and owner <> coalesce(stake_partner, verifier)
        and coalesce(stake_partner, verifier) in (old.user_a, old.user_b)
    loop
      if r.stake_kind = 'none' or r.stake_status = 'awaiting' then
        update commitments set stake_kind = 'none', stake_cents = 0, stake_status = 'none', stake_partner = null, verifier = null,
          duel_mode = null, duel_unit = null, duel_side = null, duel_terms = null
        where id = r.id;
      else
        perform split_commitment(r.id);
        if r.owner is distinct from auth.uid() then
          select split_part(display_name, ' ', 1) into other from profiles where id = coalesce(r.stake_partner, r.verifier);
          insert into activity (recipient, kind, commitment_id, title, body)
          values (r.owner, case when r.stake_kind = 'duel' then 'duel' else 'money' end, r.id, r.title,
                  '“' || r.title || '” has nothing on it any more. ' || other || ' isn’t part of it now');
        end if;
      end if;
    end loop;
  end if;
  delete from commitment_viewers cv using commitments c
  where cv.commitment_id = c.id
    and ((c.owner = old.user_a and cv.viewer = old.user_b) or (c.owner = old.user_b and cv.viewer = old.user_a));
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- 5. A new time zone also moves the runs that were already made (today's and tomorrow's), so 9:00pm is
--    9:00pm where you are now. A run that would land in the past keeps its old time. Duels keep theirs
--    too: the other person agreed to it.
-- ---------------------------------------------------------------------------
create function public.on_timezone_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  with shifted as (
    update occurrences o
    set starts_at = (o.starts_at at time zone old.timezone) at time zone new.timezone,
        ends_at = ((o.starts_at at time zone old.timezone) at time zone new.timezone) + (o.ends_at - o.starts_at)
    from commitments c
    where c.id = o.commitment_id and c.owner = new.id and c.stake_kind <> 'duel'
      and o.status = 'open' and o.source = 'schedule' and o.starts_at > now()
      and (o.starts_at at time zone old.timezone) at time zone new.timezone > now()
      and not exists (select 1 from participants pa where pa.occurrence_id = o.id and pa.result <> 'open')
    returning o.id
  )
  update participants set reminded_start = false where occurrence_id in (select id from shifted);
  return null;
end $$;
create trigger timezone_moves_runs after update of timezone on public.profiles
for each row when (old.timezone is distinct from new.timezone) execute function public.on_timezone_change();

-- ---------------------------------------------------------------------------
-- 6. None of the new functions can be called from the app.
-- ---------------------------------------------------------------------------
revoke execute on function
  public.runs_to_hold(uuid), public.runs_to_close(), public.hold_covers_until(uuid), public.runs_not_locked(uuid),
  public.end_commitment(uuid, uuid), public.split_commitment(uuid), public.leave_commitment(uuid, uuid),
  public.on_timezone_change()
from public, anon, authenticated;
grant execute on function
  public.runs_to_hold(uuid), public.runs_to_close(), public.end_commitment(uuid, uuid), public.leave_commitment(uuid, uuid)
to service_role;
