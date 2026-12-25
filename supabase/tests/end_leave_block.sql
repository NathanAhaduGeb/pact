-- Run against a migrated local database as postgres. All fixtures roll back.
-- Ending and leaving, what cron picks up, moves with a hold, time zones, blocking and reporting.
begin;
set local timezone = 'UTC';

-- A daily commitment with a run an hour from now (inside the 4 hours) and one tomorrow.
create function pg_temp.daily(p_owner uuid, p_kind text, p_partner uuid, p_verifier uuid, out cid uuid, out soon uuid, out later uuid)
language plpgsql as $$
begin
  insert into commitments(owner, title, start_time, end_time, repeat_days, starts_on, created_at, stake_kind, stake_cents, stake_partner, verifier, stake_status, duel_mode)
  values (p_owner, 'Daily ' || p_kind, '21:00', '22:00', '{1,2,3,4,5,6,7}', current_date - 5, now() - interval '5 days', p_kind,
    case when p_kind in ('solo', 'pot') then 500 else 0 end, p_partner, p_verifier, 'accepted', case when p_kind = 'duel' then 'task' end)
  returning id into cid;
  insert into commitment_viewers select cid, x from unnest(array[p_partner, p_verifier]) x where x is not null on conflict do nothing;
  insert into occurrences(commitment_id, local_date, starts_at, ends_at)
    values (cid, current_date, now() + interval '1 hour', now() + interval '2 hours') returning id into soon;
  insert into occurrences(commitment_id, local_date, starts_at, ends_at)
    values (cid, current_date + 1, now() + interval '20 hours', now() + interval '21 hours') returning id into later;
  insert into participants(occurrence_id, user_id) values (soon, p_owner), (later, p_owner);
  if p_kind = 'duel' then insert into participants(occurrence_id, user_id) values (soon, p_partner), (later, p_partner); end if;
end $$;

create function pg_temp.fails(p_sql text, p_like text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  if sqlerrm not like p_like then raise; end if;
  return true;
end $$;

do $$
declare
  me uuid := gen_random_uuid();
  sam uuid := gen_random_uuid();
  eve uuid := gen_random_uuid();
  x record;
  y record;
  copy commitments;
  occ uuid;
  moved uuid;
  msg uuid;
  circle uuid;
  code text;
  before timestamptz;
begin
  insert into auth.users(id, raw_user_meta_data) values (me, '{"full_name":"Jordan Lee"}'), (sam, '{"full_name":"Sam Carter"}'), (eve, '{"full_name":"Eve Hill"}');
  update profiles set timezone = 'UTC', has_payment_method = true where id in (me, sam, eve);
  insert into partnerships(user_a, user_b) values (least(me, sam), greatest(me, sam)), (least(me, eve), greatest(me, eve));

  -- What cron picks up ------------------------------------------------------
  select * into x from pg_temp.daily(me, 'pot', sam, sam);
  assert runs_to_hold(me) = array[x.soon, x.later], 'Both runs need holds, the soonest first';
  insert into stakes(occurrence_id, payer, amount_cents, status, payment_intent_id) values (x.soon, me, 500, 'held', 'pi_a');
  assert x.soon = any (runs_to_hold(sam)), 'The partner''s hold is still missing';
  insert into stakes(occurrence_id, payer, amount_cents) values (x.soon, sam, 500);
  assert x.soon <> all (runs_to_hold()), 'A hold being placed right now is left alone';
  update stakes set created_at = now() - interval '6 minutes' where occurrence_id = x.soon and payer = sam;
  assert x.soon = any (runs_to_hold()), 'An interrupted hold is picked up again';
  update stakes set created_at = now() - interval '23 hours' where occurrence_id = x.soon and payer = sam;
  assert x.soon <> all (runs_to_hold()), 'Too old to ask Stripe again safely';
  select * into y from pg_temp.daily(me, 'duel', sam, null);
  assert y.soon <> all (runs_to_hold()), 'Duels carry no money';

  update occurrences set starts_at = now() - interval '3 hours', ends_at = now() - interval '61 minutes' where id = y.soon;
  assert y.soon = any (runs_to_close());
  update participants set result = 'claimed' where occurrence_id = y.soon;
  assert y.soon <> all (runs_to_close()), 'Only waiting for a confirmation';
  update participants set result = 'kept' where occurrence_id = y.soon and user_id = me;
  assert y.soon <> all (runs_to_close());
  update participants set result = 'missed' where occurrence_id = y.soon;
  assert y.soon = any (runs_to_close()), 'Everyone has a result, so it still has to settle';
  update commitments set active = false where id = y.cid;

  -- Stripe details are the payer's own --------------------------------------
  perform set_config('request.jwt.claim.sub', me::text, true);
  perform set_config('role', 'authenticated', true);
  assert (select count(*) from stakes where occurrence_id = x.soon) = 1, 'Only my own stake';
  assert jsonb_array_length(occurrence_detail(x.soon) -> 'stakes') = 1;
  assert pg_temp.fails(format('update commitments set title = %L where id = %L', 'Other', x.cid), 'permission denied%');
  assert pg_temp.fails(format('select end_commitment(%L, %L)', x.cid, me), 'permission denied%');
  perform set_config('role', 'postgres', true);

  -- Leaving a pot -----------------------------------------------------------
  insert into stakes(occurrence_id, payer, amount_cents, status, payment_intent_id)
    values (x.later, me, 500, 'held', 'pi_b'), (x.later, sam, 500, 'held', 'pi_c');
  assert pg_temp.fails(format('select leave_commitment(%L, %L)', x.cid, eve), 'You’re not in this one%');
  assert leave_commitment(x.cid, sam) = array[x.later], 'Only tomorrow''s run changes';
  assert (select count(*) from hold_releases where payment_intent_id in ('pi_b', 'pi_c')) = 2, 'Both holds for tomorrow are let go';
  assert not exists(select from hold_releases where payment_intent_id = 'pi_a');
  assert (select status from stakes where payment_intent_id = 'pi_a') = 'held', 'The run inside 4 hours still counts';
  select * into copy from commitments where owner = me and active and title = 'Daily pot';
  assert copy.stake_kind = 'none' and copy.stake_partner is null and copy.starts_on = current_date + 1;
  assert (select commitment_id from occurrences where id = x.later) = copy.id;
  assert (select not active and stake_kind = 'pot' and stake_partner = sam from commitments where id = x.cid), 'Today settles on the old terms';
  perform ensure_all_days();
  assert (select count(*) from occurrences where commitment_id in (x.cid, copy.id)) = 2, 'No day runs twice';
  assert exists(select from activity where recipient = me and actor = sam and body = 'left your pot on “Daily pot”');
  assert pg_temp.fails(format('select leave_commitment(%L, %L)', x.cid, sam), 'You’re not in this one%');

  -- Leaving a duel ----------------------------------------------------------
  select * into x from pg_temp.daily(me, 'duel', sam, null);
  perform leave_commitment(x.cid, sam);
  assert (select count(*) from participants where occurrence_id = x.soon) = 2 and (select count(*) from participants where occurrence_id = x.later) = 1;

  -- Ending ------------------------------------------------------------------
  select * into x from pg_temp.daily(me, 'solo', null, sam);
  insert into stakes(occurrence_id, payer, amount_cents, status, payment_intent_id)
    values (x.soon, me, 500, 'held', 'pi_d'), (x.later, me, 500, 'held', 'pi_e');
  insert into occurrences(commitment_id, local_date, starts_at, ends_at, source)
    values (x.cid, current_date + 2, now() + interval '40 hours', now() + interval '41 hours', 'move') returning id into moved;
  assert pg_temp.fails(format('select end_commitment(%L, %L)', x.cid, sam), 'That commitment isn’t there%');
  assert end_commitment(x.cid, me) = array[x.later];
  assert not exists(select from occurrences where id = x.later) and exists(select from hold_releases where payment_intent_id = 'pi_e');
  assert (select status from stakes where payment_intent_id = 'pi_d') = 'held' and exists(select from occurrences where id = moved),
    'Ending isn''t a way out of one about to start, or one that was moved';
  perform ensure_all_days();
  assert (select count(*) from occurrences where commitment_id = x.cid) = 2, 'An ended commitment makes no new runs';
  assert exists(select from activity where recipient = sam and body = 'ended “Daily solo”');

  -- Moving with a hold ------------------------------------------------------
  select * into x from pg_temp.daily(me, 'solo', null, sam);
  assert (occurrence_detail(x.soon) ->> 'move_until')::timestamptz = now() + interval '3 days', 'No hold: any time in 3 days';
  insert into stakes(occurrence_id, payer, amount_cents, status, payment_intent_id, created_at)
    values (x.soon, me, 500, 'held', 'pi_f', now() - interval '23 hours');
  assert (occurrence_detail(x.soon) ->> 'move_until')::timestamptz = now() + interval '64 hours', '3 days 16 hours from the hold, less the run';
  assert pg_temp.fails(format('select move_occurrence(%L, %L)', x.soon, now() + interval '65 hours'), 'The hold on your card runs out%');
  occ := move_occurrence(x.soon, now() + interval '60 hours');
  assert pg_temp.fails(format('select move_occurrence(%L, %L)', occ, now() + interval '71 hours'), 'The hold on your card runs out%'),
    'Moving again can''t stretch it';

  -- A new time zone ---------------------------------------------------------
  select starts_at into before from occurrences where id = x.later;
  update participants set reminded_start = true where occurrence_id = x.later;
  update profiles set timezone = 'America/New_York' where id = me;
  assert (select starts_at at time zone 'America/New_York' = before at time zone 'UTC' and ends_at - starts_at = interval '1 hour'
    from occurrences where id = x.later), 'Same clock time, new place';
  assert (select not reminded_start from participants where occurrence_id = x.later);
  assert (select starts_at from occurrences where id = occ) = now() + interval '60 hours', 'You picked a moved run''s time yourself';
  update profiles set timezone = 'UTC' where id = me;
  assert (select starts_at from occurrences where id = x.later) = before;
  update occurrences set starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' where id = x.later;
  update profiles set timezone = 'Asia/Tokyo' where id = me;
  assert (select starts_at from occurrences where id = x.later) = now() + interval '1 hour', 'Never into the past';
  update profiles set timezone = 'UTC' where id = me;
  perform end_commitment(x.cid, me);

  -- No longer friends -------------------------------------------------------
  select * into x from pg_temp.daily(me, 'solo', null, sam);
  select * into y from pg_temp.daily(sam, 'pot', me, me);
  insert into commitments(owner, title, start_time, end_time, once_date, stake_kind, stake_cents, stake_partner, verifier, stake_status)
    values (me, 'Asked', '21:00', '22:00', current_date + 5, 'pot', 500, sam, sam, 'awaiting');
  perform set_config('role', 'authenticated', true);
  delete from partnerships where user_a = least(me, sam) and user_b = greatest(me, sam);
  perform set_config('role', 'postgres', true);
  assert not is_partner(me, sam);
  assert not exists(select from commitments where active and (stake_partner in (me, sam) or verifier in (me, sam)));
  assert (select count(*) from commitments where active and title in ('Daily solo', 'Daily pot', 'Asked') and stake_kind = 'none'
    and owner in (me, sam)) = 4, 'Everything carries on with nothing on it';
  assert not exists(select from commitment_viewers cv join commitments c on c.id = cv.commitment_id
    where cv.viewer in (me, sam) and c.owner in (me, sam));
  assert exists(select from activity where recipient = sam and kind = 'money' and body = '“Daily pot” has nothing on it any more. Jordan isn’t part of it now');
  assert not exists(select from activity where recipient = me and kind = 'money'), 'You did it, so you aren''t told';

  -- An old link doesn't undo it ---------------------------------------------
  insert into invites(inviter, accepted_by, accepted_at) values (sam, me, now()) returning invites.code into code;
  assert pg_temp.fails(format('select accept_invite(%L)', code), 'This invite has already been used.');

  -- Blocking and reporting --------------------------------------------------
  insert into circles(name, owner) values ('Gym', me) returning id into circle;
  insert into circle_members values (circle, me), (circle, eve);
  insert into messages(sender, circle_id, body) values (eve, circle, 'Rude') returning id into msg;
  perform report_user(eve, 'Harassment', msg);
  assert (select reported = eve and message_body = 'Rude' and reported_name = 'Eve Hill' from reports where reporter = me);
  assert pg_temp.fails(format('select report_user(%L, %L)', gen_random_uuid(), 'Spam'), 'Not found');
  insert into messages(sender, recipient, body) values (sam, eve, 'Private') returning id into occ;
  assert pg_temp.fails(format('select report_user(%L, %L, %L)', sam, 'Spam', occ), 'That message isn’t there%'), 'Not a way to read other threads';

  perform set_config('role', 'authenticated', true);
  assert exists(select from messages where id = msg);
  assert pg_temp.fails('select * from reports', 'permission denied%');
  perform block_user(eve);
  assert not exists(select from messages where id = msg), 'Their messages are hidden';
  assert my_blocks() -> 0 ->> 'display_name' = 'Eve Hill';
  perform set_config('role', 'postgres', true);
  assert not is_partner(me, eve) and not exists(select from circle_members where circle_id = circle and user_id = eve);
  insert into activity(recipient, actor, kind, body) values (me, eve, 'msg', 'hello');
  assert not exists(select from activity where recipient = me and body = 'hello');
  insert into invites(inviter) values (eve) returning invites.code into code;
  assert pg_temp.fails(format('select accept_invite(%L)', code), 'You blocked this person%');
  insert into invites(inviter) values (me) returning invites.code into code;
  perform set_config('request.jwt.claim.sub', eve::text, true);
  assert pg_temp.fails(format('select accept_invite(%L)', code), 'That invite link isn''t valid.');
  perform set_config('request.jwt.claim.sub', me::text, true);
  perform set_config('role', 'authenticated', true);
  delete from blocks where blocked = eve;
  assert exists(select from messages where id = msg);
  perform set_config('role', 'postgres', true);

  -- Deleting an account still works with friends and commitments in place ---
  insert into partnerships(user_a, user_b) values (least(me, sam), greatest(me, sam));
  perform pg_temp.daily(me, 'solo', null, sam);
  perform set_config('request.jwt.claim.sub', '', true);
  -- What delete-account does first.
  update commitments set stake_kind = 'none', stake_cents = 0, stake_status = 'none', stake_partner = null, verifier = null,
    duel_mode = null, duel_unit = null, duel_side = null, duel_terms = null
  where me in (stake_partner, verifier);
  delete from auth.users where id = me;
  assert not exists(select from profiles where id = me);
end $$;
rollback;
