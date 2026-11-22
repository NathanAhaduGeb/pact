-- ledger (ldgr): core schema.
-- Money never touches these tables directly: Stripe holds and moves it, and the
-- edge functions (service role) are the only writers of anything money-related.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null default '',
  tone text not null default 'slate' check (tone in ('slate', 'clay', 'sage')),
  timezone text not null default 'UTC',
  stripe_customer_id text,
  has_payment_method boolean not null default false,
  stripe_account_id text,
  payouts_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tones text[] := array['slate', 'clay', 'sage'];
  name text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '');
begin
  insert into public.profiles (id, display_name, tone)
  values (new.id, name, tones[1 + floor(random() * 3)::int]);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Partners and invites
-- ---------------------------------------------------------------------------
create table public.partnerships (
  user_a uuid not null references public.profiles on delete cascade,
  user_b uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

create table public.invites (
  code text primary key default encode(gen_random_bytes(5), 'hex'),
  inviter uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  accepted_by uuid references public.profiles on delete set null,
  accepted_at timestamptz
);

create or replace function public.is_partner(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partnerships
    where user_a = least(a, b) and user_b = greatest(a, b)
  );
$$;

create or replace function public.create_invite() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into invites (inviter) values (auth.uid()) returning code into c;
  return c;
end $$;

create or replace function public.invite_preview(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('inviter', p.display_name, 'tone', p.tone, 'accepted', i.accepted_by is not null)
  from invites i join profiles p on p.id = i.inviter
  where i.code = lower(trim(p_code));
$$;

create or replace function public.accept_invite(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv invites;
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into inv from invites where code = lower(trim(p_code)) for update;
  if not found then raise exception 'That invite link isn''t valid.'; end if;
  if inv.inviter = me then raise exception 'That''s your own invite. Send it to someone else.'; end if;
  if inv.accepted_by is not null and inv.accepted_by <> me then
    raise exception 'Someone has already used this invite.';
  end if;
  update invites set accepted_by = me, accepted_at = now() where code = inv.code;
  insert into partnerships (user_a, user_b)
  values (least(me, inv.inviter), greatest(me, inv.inviter))
  on conflict do nothing;
  return inv.inviter;
end $$;

-- ---------------------------------------------------------------------------
-- Commitments
-- ---------------------------------------------------------------------------
create table public.commitments (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  start_time time not null,
  end_time time not null,                       -- earlier than start means it ends the next day
  repeat_days smallint[] not null default '{}', -- ISO weekdays, 1 = Monday ... 7 = Sunday; empty = once
  once_date date,
  stake_kind text not null default 'none' check (stake_kind in ('none', 'solo', 'pot', 'duel')),
  stake_cents int not null default 0 check (stake_cents between 0 and 10000),
  stake_partner uuid references public.profiles on delete set null,
  verifier uuid references public.profiles on delete set null,  -- who confirms "kept" for My money
  punishment text check (char_length(punishment) <= 80),        -- what the loser of a duel does
  stake_status text not null default 'none' check (stake_status in ('none', 'awaiting', 'accepted', 'declined')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (start_time <> end_time),
  check (cardinality(repeat_days) > 0 or once_date is not null),
  check ((stake_kind in ('solo', 'pot')) = (stake_cents > 0)),
  check (stake_kind not in ('pot', 'duel') or stake_partner is not null),
  check (stake_kind <> 'duel' or punishment is not null)
);
create index on public.commitments (owner) where active;

create table public.commitment_viewers (
  commitment_id uuid not null references public.commitments on delete cascade,
  viewer uuid not null references public.profiles on delete cascade,
  primary key (commitment_id, viewer)
);

-- ---------------------------------------------------------------------------
-- Occurrences: one per commitment per day it runs (plus any moved copies).
-- Participants: who has to keep it. One row normally, two for a duel.
-- ---------------------------------------------------------------------------
create table public.occurrences (
  id uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.commitments on delete cascade,
  local_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'moved', 'resolved')),
  source text not null default 'schedule' check (source in ('schedule', 'move')),
  moved_from uuid references public.occurrences on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create unique index occurrences_one_per_day on public.occurrences (commitment_id, local_date) where source = 'schedule';
create index on public.occurrences (ends_at) where status = 'open';

create table public.participants (
  occurrence_id uuid not null references public.occurrences on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  -- claimed = says they kept it, waiting for the other person to confirm
  result text not null default 'open' check (result in ('open', 'claimed', 'kept', 'missed')),
  note text check (char_length(note) <= 280),
  checked_at timestamptz,
  confirmed_by uuid references public.profiles on delete set null,
  confirmed_at timestamptz,
  disputed boolean not null default false, -- the confirmer said it wasn't done
  auto boolean not null default false, -- marked missed by the system after the deadline
  primary key (occurrence_id, user_id)
);
create index on public.participants (user_id);

-- ---------------------------------------------------------------------------
-- Stakes: one Stripe hold per payer per occurrence.
-- held -> released (kept, nothing charged) or captured (missed).
-- Captured money waits 24 hours (the mistake window) before it is transferred.
-- ---------------------------------------------------------------------------
create table public.stakes (
  id uuid primary key default gen_random_uuid(),
  occurrence_id uuid not null references public.occurrences on delete cascade,
  payer uuid not null references public.profiles on delete cascade,
  amount_cents int not null check (amount_cents > 0),
  payment_intent_id text unique,
  charge_id text,
  status text not null default 'pending'
    check (status in ('pending', 'held', 'released', 'captured', 'refunded', 'failed', 'expired')),
  error text,
  recipient_kind text check (recipient_kind in ('winner', 'cause')),
  recipient_user uuid references public.profiles on delete set null,
  captured_at timestamptz,
  payable_after timestamptz,
  transfer_id text,
  transfer_status text not null default 'none' check (transfer_status in ('none', 'pending', 'paid', 'blocked')),
  created_at timestamptz not null default now(),
  unique (occurrence_id, payer)
);

-- ---------------------------------------------------------------------------
-- Activity feed
-- ---------------------------------------------------------------------------
create table public.activity (
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null references public.profiles on delete cascade,
  actor uuid references public.profiles on delete set null,
  kind text not null check (kind in ('kept', 'missed', 'moved', 'new', 'msg', 'badge', 'money', 'stake_invite', 'stake_reply',
                                     'confirm_request', 'confirmed', 'disputed', 'punishment')),
  occurrence_id uuid references public.occurrences on delete set null,
  commitment_id uuid references public.commitments on delete set null,
  title text,
  body text not null,
  note text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index on public.activity (recipient, created_at desc);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.partnerships enable row level security;
alter table public.invites enable row level security;
alter table public.commitments enable row level security;
alter table public.commitment_viewers enable row level security;
alter table public.occurrences enable row level security;
alter table public.participants enable row level security;
alter table public.stakes enable row level security;
alter table public.activity enable row level security;

create policy "see self and partners" on public.profiles for select
  using (id = auth.uid() or public.is_partner(id, auth.uid()));
create policy "edit self" on public.profiles for update using (id = auth.uid());
revoke update on public.profiles from authenticated, anon;
grant update (display_name, tone, timezone) on public.profiles to authenticated;

create policy "see my partnerships" on public.partnerships for select
  using (auth.uid() in (user_a, user_b));
create policy "end a partnership" on public.partnerships for delete
  using (auth.uid() in (user_a, user_b));

create policy "see my invites" on public.invites for select using (inviter = auth.uid());
create policy "cancel my invites" on public.invites for delete using (inviter = auth.uid() and accepted_by is null);

create or replace function public.can_see_commitment(c uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from commitments where id = c and (owner = u or stake_partner = u or verifier = u))
      or exists (select 1 from commitment_viewers where commitment_id = c and viewer = u);
$$;

create policy "see commitments I'm part of" on public.commitments for select
  using (public.can_see_commitment(id, auth.uid()));
create policy "edit my commitments" on public.commitments for update using (owner = auth.uid());
revoke update on public.commitments from authenticated, anon;
grant update (title, active) on public.commitments to authenticated;

create policy "see viewers" on public.commitment_viewers for select
  using (public.can_see_commitment(commitment_id, auth.uid()));

create policy "see occurrences" on public.occurrences for select
  using (public.can_see_commitment(commitment_id, auth.uid()));

create policy "see participants" on public.participants for select
  using (exists (select 1 from occurrences o where o.id = occurrence_id and public.can_see_commitment(o.commitment_id, auth.uid())));

create policy "see stakes" on public.stakes for select
  using (payer = auth.uid() or exists (
    select 1 from occurrences o where o.id = occurrence_id and public.can_see_commitment(o.commitment_id, auth.uid())));

create policy "see my activity" on public.activity for select using (recipient = auth.uid());
create policy "mark my activity read" on public.activity for update using (recipient = auth.uid());
revoke update on public.activity from authenticated, anon;
grant update (read_at) on public.activity to authenticated;

-- ---------------------------------------------------------------------------
-- Scheduling
-- ---------------------------------------------------------------------------

-- Creates the occurrence for one commitment on one local date, if it runs that day.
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
  if cardinality(c.repeat_days) > 0 then
    if not (extract(isodow from p_date)::smallint = any (c.repeat_days)) then return null; end if;
    if p_date < (c.created_at at time zone (select timezone from profiles where id = c.owner))::date then return null; end if;
  elsif c.once_date is distinct from p_date then
    return null;
  end if;
  if c.stake_kind in ('pot', 'duel') and c.stake_status = 'declined' then return null; end if;

  select timezone into tz from profiles where id = c.owner;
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

-- Makes sure today's and tomorrow's occurrences exist for one person.
create or replace function public.ensure_my_days(p_user uuid default auth.uid()) returns void
language plpgsql security definer set search_path = public as $$
declare
  tz text;
  today date;
  c record;
begin
  if p_user is null then return; end if;
  if auth.uid() is not null and auth.uid() <> p_user then raise exception 'Not allowed'; end if;
  select timezone into tz from profiles where id = p_user;
  today := (now() at time zone coalesce(tz, 'UTC'))::date;
  for c in select id from commitments where owner = p_user and active loop
    perform ensure_occurrence(c.id, today);
    perform ensure_occurrence(c.id, today + 1);
  end loop;
end $$;

-- Cron: every person, today and tomorrow. Service role only.
create or replace function public.ensure_all_days() returns void
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  for p in select distinct owner from commitments where active loop
    perform ensure_my_days(p.owner);
  end loop;
end $$;
revoke execute on function public.ensure_all_days() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Creating commitments
-- ---------------------------------------------------------------------------
create or replace function public.notify_viewers(
  p_commitment uuid, p_actor uuid, p_kind text, p_body text, p_occurrence uuid default null, p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  c commitments;
  v record;
begin
  select * into c from commitments where id = p_commitment;
  for v in
    select viewer as uid from commitment_viewers where commitment_id = p_commitment
    union
    select c.stake_partner where c.stake_partner is not null
    union
    select c.verifier where c.verifier is not null
  loop
    if v.uid is not null and v.uid <> p_actor then
      insert into activity (recipient, actor, kind, occurrence_id, commitment_id, title, body, note)
      values (v.uid, p_actor, p_kind, p_occurrence, p_commitment, c.title, p_body, p_note);
    end if;
  end loop;
end $$;
revoke execute on function public.notify_viewers(uuid, uuid, text, text, uuid, text) from public, anon, authenticated;

create or replace function public.create_commitment(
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
  p_punishment text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  cid uuid;
  v uuid;
  tz text;
  today date;
  partner_name text;
  v_status text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_stake_kind in ('solo', 'pot') then
    if p_stake_cents < 100 or p_stake_cents > 10000 then raise exception 'Stakes are between $1 and $100.'; end if;
    if not (select has_payment_method from profiles where id = me) then
      raise exception 'Add a card before putting money on it.';
    end if;
  end if;
  if p_stake_kind in ('pot', 'duel') then
    if p_stake_partner is null or not is_partner(me, p_stake_partner) then
      raise exception 'Pick a partner for this.';
    end if;
  end if;
  -- Anything but "just my word" needs someone else to confirm it was done.
  if p_stake_kind = 'solo' and (p_verifier is null or not is_partner(me, p_verifier)) then
    raise exception 'Pick the partner who confirms you did it.';
  end if;
  if p_stake_kind = 'duel' and char_length(trim(coalesce(p_punishment, ''))) = 0 then
    raise exception 'Pick a punishment for the duel.';
  end if;
  foreach v in array coalesce(p_viewers, '{}') loop
    if not is_partner(me, v) then raise exception 'You can only share with your partners.'; end if;
  end loop;

  v_status := case p_stake_kind when 'none' then 'none' when 'solo' then 'accepted' else 'awaiting' end;
  insert into commitments (owner, title, start_time, end_time, repeat_days, once_date,
                           stake_kind, stake_cents, stake_partner, stake_status, verifier, punishment)
  values (me, trim(p_title), p_start, p_end, coalesce(p_repeat, '{}'),
          case when cardinality(coalesce(p_repeat, '{}')) = 0 then p_once else null end,
          p_stake_kind, case when p_stake_kind in ('solo', 'pot') then p_stake_cents else 0 end,
          case when p_stake_kind in ('pot', 'duel') then p_stake_partner else null end, v_status,
          case p_stake_kind when 'solo' then p_verifier when 'pot' then p_stake_partner else null end,
          case when p_stake_kind = 'duel' then trim(p_punishment) else null end)
  returning id into cid;

  insert into commitment_viewers (commitment_id, viewer)
  select cid, x from unnest(coalesce(p_viewers, '{}')) x on conflict do nothing;
  if p_stake_kind in ('pot', 'duel') then
    insert into commitment_viewers (commitment_id, viewer) values (cid, p_stake_partner) on conflict do nothing;
  end if;
  if p_stake_kind = 'solo' then
    insert into commitment_viewers (commitment_id, viewer) values (cid, p_verifier) on conflict do nothing;
  end if;

  select timezone into tz from profiles where id = me;
  today := (now() at time zone tz)::date;
  perform ensure_occurrence(cid, today);
  perform ensure_occurrence(cid, today + 1);

  perform notify_viewers(cid, me, 'new', 'committed to “' || trim(p_title) || '”');
  if v_status = 'awaiting' then
    insert into activity (recipient, actor, kind, commitment_id, title, body)
    values (p_stake_partner, me, 'stake_invite', cid, trim(p_title),
            case p_stake_kind when 'pot' then 'wants a ' || '$' || (p_stake_cents * 2 / 100)::text || ' pot on “' || trim(p_title) || '”'
                              else 'challenged you to a duel on “' || trim(p_title) || '”' end);
  end if;
  return cid;
end $$;

-- Moving: before it ends, at most 4 times a week, never for duels.
create or replace function public.moves_left(p_user uuid default auth.uid()) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, 4 - count(*))::int
  from occurrences o
  join commitments c on c.id = o.commitment_id
  join profiles p on p.id = c.owner
  where c.owner = p_user
    and o.status = 'moved'
    and date_trunc('week', o.created_at at time zone p.timezone) = date_trunc('week', now() at time zone p.timezone);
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

create or replace function public.send_cheer(p_to uuid, p_message text, p_occurrence uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not is_partner(auth.uid(), p_to) then raise exception 'You can only cheer on your partners.'; end if;
  if char_length(trim(p_message)) = 0 or char_length(p_message) > 280 then raise exception 'Write a short message.'; end if;
  if p_occurrence is not null then
    select c.title into t from occurrences o join commitments c on c.id = o.commitment_id where o.id = p_occurrence;
  end if;
  insert into activity (recipient, actor, kind, occurrence_id, title, body, note)
  values (p_to, auth.uid(), 'msg', p_occurrence, t,
          case when t is null then 'sent you a note' else 'cheered you on for “' || t || '”' end, trim(p_message));
end $$;

-- ---------------------------------------------------------------------------
-- Stats: kept %, tier, streak, money
-- Tiers: Flaky < 70% <= Steady < 85% <= Solid < 93% <= Ironclad, over 30 days.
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
  day_kept int; day_missed int;
  n_commit int;
  money_cents int;
begin
  if me is null or (p_user <> me and not is_partner(me, p_user)) then raise exception 'Not allowed'; end if;
  select timezone into tz from profiles where id = p_user;
  today := (now() at time zone tz)::date;

  select count(*) filter (where pa.result = 'kept'), count(*) filter (where pa.result = 'missed')
    into k, m
  from participants pa join occurrences o on o.id = pa.occurrence_id
  where pa.user_id = p_user and o.local_date > today - 30 and pa.result <> 'open';

  pct := case when k + m = 0 then null else round(100.0 * k / (k + m)) end;
  tier := case when pct is null then 'Steady' when pct >= 93 then 'Ironclad' when pct >= 85 then 'Solid' when pct >= 70 then 'Steady' else 'Flaky' end;
  next_tier := case tier when 'Flaky' then 'Steady' when 'Steady' then 'Solid' when 'Solid' then 'Ironclad' else null end;
  next_t := case tier when 'Flaky' then 70 when 'Steady' then 85 when 'Solid' then 93 else null end;

  -- Streak: consecutive days, ending today or yesterday, with at least one kept and none missed.
  d := today;
  loop
    select count(*) filter (where pa.result = 'kept'), count(*) filter (where pa.result = 'missed')
      into day_kept, day_missed
    from participants pa join occurrences o on o.id = pa.occurrence_id
    where pa.user_id = p_user and o.local_date = d and o.status <> 'moved';
    if day_missed > 0 then exit; end if;
    if day_kept = 0 then
      if d = today then d := d - 1; continue; end if;
      exit;
    end if;
    streak := streak + 1;
    d := d - 1;
    if streak > 3650 then exit; end if;
  end loop;

  select count(distinct o.commitment_id) into n_commit
  from participants pa join occurrences o on o.id = pa.occurrence_id
  where pa.user_id = p_user and o.local_date > today - 30;

  -- Net money this month, only shown to yourself: received from duels minus captured stakes.
  money_cents := 0;
  if p_user = me then
    select coalesce(sum(case when s.recipient_user = me and s.payer <> me and s.status = 'captured' then s.amount_cents else 0 end), 0)
         - coalesce(sum(case when s.payer = me and s.status = 'captured' then s.amount_cents else 0 end), 0)
      into money_cents
    from stakes s
    where (s.payer = me or s.recipient_user = me)
      and date_trunc('month', s.captured_at at time zone tz) = date_trunc('month', now() at time zone tz);
  end if;

  return jsonb_build_object(
    'kept_pct', pct, 'kept', k, 'missed', m, 'commitments', n_commit, 'streak', streak,
    'tier', tier, 'next_tier', next_tier, 'next_threshold', next_t, 'money_cents', money_cents
  );
end $$;

-- ---------------------------------------------------------------------------
-- Read models for the app (one round trip per screen)
-- ---------------------------------------------------------------------------

-- Everything I take part in on a local date.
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
      'opponent', (select p.display_name from participants op join profiles p on p.id = op.user_id
                   where op.occurrence_id = o.id and op.user_id <> auth.uid() limit 1),
      'owner_name', (select display_name from profiles where id = c.owner),
      'stakeHeld', exists (select 1 from stakes s where s.occurrence_id = o.id and s.status = 'held')
    ) as item
    from participants pa
    join occurrences o on o.id = pa.occurrence_id
    join commitments c on c.id = o.commitment_id
    where pa.user_id = auth.uid() and o.local_date = p_date and o.status <> 'moved'
  ) t;
$$;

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
        'confirmed_by', pa.confirmed_by, 'confirmed_at', pa.confirmed_at, 'disputed', pa.disputed))
      from participants pa join profiles p on p.id = pa.user_id where pa.occurrence_id = o.id), '[]'::jsonb),
    'viewers', coalesce((select jsonb_agg(p.display_name) from commitment_viewers cv join profiles p on p.id = cv.viewer
      where cv.commitment_id = c.id and cv.viewer <> c.owner), '[]'::jsonb),
    'stakes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'payer', s.payer, 'amount_cents', s.amount_cents, 'status', s.status,
        'recipient_kind', s.recipient_kind, 'recipient_user', s.recipient_user,
        'payable_after', s.payable_after, 'transfer_status', s.transfer_status))
      from stakes s where s.occurrence_id = o.id), '[]'::jsonb),
    'moves_left', moves_left(c.owner)
  );
end $$;

create or replace function public.my_partners() returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (
    select case when user_a = auth.uid() then user_b else user_a end as pid, created_at
    from partnerships where auth.uid() in (user_a, user_b)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'display_name', p.display_name, 'tone', p.tone, 'since', m.created_at,
    'live', (select c.title from participants pa join occurrences o on o.id = pa.occurrence_id
             join commitments c on c.id = o.commitment_id
             where pa.user_id = p.id and pa.result = 'open' and o.status = 'open'
               and now() between o.starts_at and o.ends_at and can_see_commitment(c.id, auth.uid())
             limit 1),
    'today_open', (select count(*) from participants pa join occurrences o on o.id = pa.occurrence_id
                   where pa.user_id = p.id and o.local_date = (now() at time zone p.timezone)::date
                     and o.status = 'open' and pa.result = 'open'),
    'today_kept', (select count(*) from participants pa join occurrences o on o.id = pa.occurrence_id
                   where pa.user_id = p.id and o.local_date = (now() at time zone p.timezone)::date and pa.result = 'kept'),
    'sees', (select string_agg(c.title, ', ') from commitment_viewers cv join commitments c on c.id = cv.commitment_id
             where cv.viewer = p.id and c.owner = auth.uid() and c.active),
    'stats', user_stats(p.id)
  ) order by p.display_name), '[]'::jsonb)
  from mine m join profiles p on p.id = m.pid;
$$;

-- A partner's recent results that I'm allowed to see.
create or replace function public.partner_history(p_partner uuid, p_days int default 14) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'occurrence_id', o.id, 'local_date', o.local_date, 'title', c.title, 'starts_at', o.starts_at, 'ends_at', o.ends_at,
    'status', o.status, 'result', pa.result, 'note', pa.note, 'stake_kind', c.stake_kind, 'stake_cents', c.stake_cents,
    'stake_partner', c.stake_partner
  ) order by o.starts_at desc), '[]'::jsonb)
  from participants pa
  join occurrences o on o.id = pa.occurrence_id
  join commitments c on c.id = o.commitment_id
  join profiles p on p.id = pa.user_id
  where pa.user_id = p_partner
    and is_partner(auth.uid(), p_partner)
    and can_see_commitment(c.id, auth.uid())
    and o.local_date > (now() at time zone p.timezone)::date - p_days;
$$;

-- My own history for the Ledger tab.
create or replace function public.my_history(p_limit int default 40) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by (row ->> 'starts_at') desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'occurrence_id', o.id, 'local_date', o.local_date, 'title', c.title, 'starts_at', o.starts_at,
      'status', o.status, 'result', pa.result,
      'moved_to', (select starts_at from occurrences n where n.moved_from = o.id limit 1),
      'stake', (select jsonb_build_object('id', s.id, 'amount_cents', s.amount_cents, 'status', s.status,
                  'recipient_kind', s.recipient_kind, 'payable_after', s.payable_after, 'transfer_status', s.transfer_status)
                from stakes s where s.occurrence_id = o.id and s.payer = auth.uid() limit 1),
      'won_cents', (select coalesce(sum(s.amount_cents), 0) from stakes s
                    where s.occurrence_id = o.id and s.recipient_user = auth.uid() and s.payer <> auth.uid() and s.status = 'captured')
    ) as row
    from participants pa
    join occurrences o on o.id = pa.occurrence_id
    join commitments c on c.id = o.commitment_id
    where pa.user_id = auth.uid() and (pa.result <> 'open' or o.status = 'moved')
    order by o.starts_at desc
    limit p_limit
  ) t;
$$;

create or replace function public.pending_stake_invites() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'commitment', to_jsonb(c), 'owner_name', p.display_name, 'owner_tone', p.tone)), '[]'::jsonb)
  from commitments c join profiles p on p.id = c.owner
  where c.stake_partner = auth.uid() and c.stake_status = 'awaiting' and c.active;
$$;

-- Check-ins that are waiting for me to confirm.
create or replace function public.pending_confirmations() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'occurrence_id', o.id, 'user_id', pa.user_id, 'name', p.display_name, 'tone', p.tone,
    'title', c.title, 'starts_at', o.starts_at, 'ends_at', o.ends_at, 'checked_at', pa.checked_at, 'note', pa.note,
    'stake_kind', c.stake_kind, 'stake_cents', c.stake_cents, 'punishment', c.punishment
  ) order by pa.checked_at), '[]'::jsonb)
  from participants pa
  join occurrences o on o.id = pa.occurrence_id
  join commitments c on c.id = o.commitment_id
  join profiles p on p.id = pa.user_id
  where pa.result = 'claimed'
    and pa.user_id <> auth.uid()
    and case c.stake_kind
          when 'solo' then c.verifier = auth.uid()
          when 'pot' then c.stake_partner = auth.uid()
          when 'duel' then exists (select 1 from participants me where me.occurrence_id = o.id and me.user_id = auth.uid())
          else false
        end;
$$;

grant execute on function
  public.pending_confirmations(),
  public.create_invite(), public.invite_preview(text), public.accept_invite(text),
  public.ensure_my_days(uuid), public.create_commitment(text, time, time, smallint[], date, uuid[], text, int, uuid, uuid, text),
  public.moves_left(uuid), public.move_occurrence(uuid, timestamptz, text), public.send_cheer(uuid, text, uuid),
  public.user_stats(uuid), public.day_items(date), public.occurrence_detail(uuid), public.my_partners(),
  public.partner_history(uuid, int), public.my_history(int), public.pending_stake_invites()
to authenticated;

-- Internal helpers are not callable from the app.
revoke execute on function public.ensure_occurrence(uuid, date) from public, anon, authenticated;
