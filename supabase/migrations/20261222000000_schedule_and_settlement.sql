-- Each new pot proposal needs a fresh response, even if the invite screen was already open.
alter table public.commitments add column invite_version uuid not null default gen_random_uuid();

-- A new repeating commitment starts with the first scheduled time still ahead.
-- Store the adjusted date so the next cron run cannot recreate a past run.
create function public.normalize_first_day() returns trigger
language plpgsql set search_path = public as $$
declare
  tz text;
  today date;
begin
  if cardinality(new.repeat_days) > 0 then
    select timezone into tz from profiles where id = new.owner;
    today := (now() at time zone tz)::date;
    if new.starts_on = today and (today + new.start_time) at time zone tz <= now() then
      new.starts_on := today + 1;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.normalize_first_day() from public, anon, authenticated;
create trigger normalize_first_day before insert on public.commitments
for each row execute function public.normalize_first_day();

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

  -- A skipped local start (e.g. 02:30 in spring) shifts forward. Preserve the
  -- intended duration there, even if both local endpoints map to the same instant.
  if e <= s or (s at time zone tz) <> p_date + c.start_time then
    e := s + (c.end_time - c.start_time)
           + case when c.end_time <= c.start_time then interval '24 hours' else interval '0' end;
  end if;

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

-- Include an unfinished overnight run through the one-hour grace period.
-- Keep its original local_date for the ledger and streaks.
create or replace function public.day_items(p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(item order by (item -> 'occurrence' ->> 'starts_at')), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'occurrence', to_jsonb(o),
      'commitment', to_jsonb(c),
      'mine', to_jsonb(pa),
      'viewers', coalesce((select jsonb_agg(p.display_name order by p.display_name)
                           from commitment_viewers cv join profiles p on p.id = cv.viewer
                           where cv.commitment_id = c.id and cv.viewer <> auth.uid()), '[]'::jsonb),
      'circles', coalesce((select jsonb_agg(ci.name order by ci.name)
                           from commitment_circles cc join circles ci on ci.id = cc.circle_id
                           where cc.commitment_id = c.id), '[]'::jsonb),
      'opponent', (select p.display_name from participants op join profiles p on p.id = op.user_id
                   where op.occurrence_id = o.id and op.user_id <> auth.uid() limit 1),
      'owner_name', (select display_name from profiles where id = c.owner),
      'stakeHeld', exists (select 1 from stakes s where s.occurrence_id = o.id and s.status = 'held')
    ) as item
    from participants pa
    join occurrences o on o.id = pa.occurrence_id
    join commitments c on c.id = o.commitment_id
    where pa.user_id = auth.uid() and o.status <> 'moved'
      and (o.local_date = p_date or (
        o.local_date < p_date and pa.result = 'open' and o.status = 'open'
        and p_date = (now() at time zone (select timezone from profiles where id = auth.uid()))::date
        and o.starts_at <= now() and now() < o.ends_at + interval '1 hour'
      ))
  ) t;
$$;

-- Enforce the deadline on the write, independent of cron timing. Cron's auto-miss
-- and forgotten-count updates use their own path and can still run after close.
create function public.record_check_in(
  p_occurrence uuid, p_user uuid, p_result text, p_note text, p_count int
) returns void
language plpgsql set search_path = public as $$
declare
  o occurrences;
  checked timestamptz;
begin
  select * into o from occurrences where id = p_occurrence for update;
  checked := clock_timestamp();
  if not found or o.status <> 'open' then raise exception 'This one is already settled.'; end if;
  if checked >= o.ends_at + interval '1 hour' then raise exception 'The check-in window has closed.'; end if;
  if p_result not in ('claimed', 'kept', 'missed') or (p_result <> 'missed' and checked < o.starts_at) then
    raise exception 'Check in once it starts.';
  end if;
  update participants set result = p_result, note = p_note, checked_at = checked, count = coalesce(p_count, count)
  where occurrence_id = p_occurrence and user_id = p_user and result = 'open';
  if not found then raise exception 'You’ve already checked in for this one.'; end if;
end $$;
revoke execute on function public.record_check_in(uuid, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.record_check_in(uuid, uuid, text, text, int) to service_role;

-- Rebuild in the same transaction as the edit. Deleting a held stake queues
-- its cancellation below, so the old agreement cannot fund the new schedule.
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
  if p_approved_by is not null then
    perform 1 from commitment_edits where id = p_edit_id and commitment_id = c.id
      and status = 'pending' and approver = p_approved_by and changes = p_edit for update;
    if not found then raise exception 'That change is no longer waiting for approval.'; end if;
  end if;
  select timezone into tz from profiles where id = c.owner;
  today := (now() at time zone tz)::date;
  if cardinality(v_repeat) > 0 then
    v_once := null;
    v_starts := coalesce(v_starts, c.starts_on, today);
    -- Adding today to a schedule must not manufacture an overdue run.
    -- An existing run still keeps its original time in rebuild_occurrences.
    if v_starts <= today and extract(isodow from today)::smallint = any(v_repeat)
       and (today + v_start) at time zone tz <= now()
       and not exists (select 1 from occurrences where commitment_id = c.id
                       and local_date = today and source = 'schedule') then
      v_starts := today + 1;
    end if;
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

  -- The dates and frequency determine how often both payers can be charged.
  if v_kind = 'pot' and not same_when then same_stake := false; end if;

  -- A moved run keeps its original holds and is never rebuilt.
  if not same_stake and exists (
    select 1 from occurrences where commitment_id = c.id and status = 'open' and source = 'move'
  ) then
    raise exception 'Wait until the moved commitment settles before changing what’s on it.';
  end if;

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
      duel_mode = n_mode, duel_unit = n_unit, duel_side = n_side, duel_terms = n_terms, stake_status = v_status,
      invite_version = gen_random_uuid()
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
  perform rebuild_occurrences(c.id, rebuild);
  return rebuild;
end $$;

-- Durable cancellation requests outlive rebuilt occurrences. Only service_role
-- can read these Stripe IDs. Dequeue and notify together after Stripe confirms.
create table public.hold_releases (
  payment_intent_id text primary key,
  occurrence_id uuid not null,
  queued_at timestamptz not null default now()
);
alter table public.hold_releases enable row level security;
revoke all on public.hold_releases from public, anon, authenticated;
grant all on public.hold_releases to service_role;
create index on public.hold_releases (queued_at);

create function public.queue_hold_release() returns trigger
language plpgsql security definer set search_path = public as $$
declare occ uuid;
begin
  if tg_op = 'DELETE' then
    insert into hold_releases(payment_intent_id, occurrence_id)
    values (old.payment_intent_id, old.occurrence_id) on conflict do nothing;
    return null;
  end if;
  -- Either settlement or a slow authorization may finish first.
  if tg_table_name = 'occurrences' then occ := new.id;
  else occ := new.occurrence_id;
  end if;
  insert into hold_releases(payment_intent_id, occurrence_id)
  select s.payment_intent_id, o.id from stakes s
    join occurrences o on o.id = s.occurrence_id
    join commitments c on c.id = o.commitment_id
    join participants pa on pa.occurrence_id = o.id and pa.user_id = c.owner
  where o.id = occ and o.status = 'resolved' and pa.result = 'kept'
    and s.status = 'held' and s.payment_intent_id is not null
  on conflict do nothing;
  return null;
end $$;
revoke execute on function public.queue_hold_release() from public, anon, authenticated;
create trigger release_on_settlement after update of status on public.occurrences
for each row when (new.status = 'resolved') execute function public.queue_hold_release();
create trigger release_late_hold after update of status on public.stakes
for each row when (new.status = 'held') execute function public.queue_hold_release();
create trigger release_removed_hold after delete on public.stakes
for each row when (old.status = 'held' and old.payment_intent_id is not null)
execute function public.queue_hold_release();

create function public.finish_hold_release(p_intent text) returns boolean
language plpgsql set search_path = public as $$
declare s stakes;
begin
  delete from hold_releases where payment_intent_id = p_intent;
  if not found then return false; end if;
  update stakes set status = 'released', error = null
  where payment_intent_id = p_intent and status = 'held' returning * into s;
  -- A rebuilt run no longer has a stake or a kept result to announce.
  if found then
    insert into activity(recipient, kind, body, occurrence_id, commitment_id, title)
    select s.payer, 'money', format('“%s” was kept. Your $%s hold was released', c.title,
      trim_scale(s.amount_cents / 100.0)), o.id, c.id, c.title
    from occurrences o join commitments c on c.id = o.commitment_id where o.id = s.occurrence_id;
  end if;
  return true;
end $$;
revoke execute on function public.finish_hold_release(text) from public, anon, authenticated;
grant execute on function public.finish_hold_release(text) to service_role;
