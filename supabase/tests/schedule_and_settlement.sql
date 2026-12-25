-- Run against a migrated local database as postgres. All fixtures roll back.
begin;
set local timezone = 'UTC';
do $$
declare
  me uuid := gen_random_uuid();
  partner uuid := gen_random_uuid();
  cid uuid;
  occ uuid;
  version uuid;
  proposal jsonb;
  request_id uuid;
  deadline_rejected boolean := false;
begin
  perform set_config('request.jwt.claim.sub', me::text, true);
  insert into auth.users(id) values (me), (partner);
  update profiles set timezone = 'UTC', has_payment_method = true where id in (me, partner);
  insert into partnerships(user_a, user_b) values (least(me, partner), greatest(me, partner));

  cid := create_commitment('Daily', '00:00', '00:01', '{1,2,3,4,5,6,7}', null, '{}', 'none', 0, null);
  perform ensure_my_days(me);
  assert not exists(select from occurrences where commitment_id = cid and local_date = current_date),
    'A new repeat must not create a past run, even on the next cron tick';
  assert (select count(*) from occurrences where commitment_id = cid and local_date = current_date + 1) = 1;

  -- Use a fixed DST transition, independent of when the tests run.
  update profiles set timezone = 'America/New_York' where id = me;
  insert into commitments(owner, title, start_time, end_time, once_date)
    values (me, 'Spring', '02:30', '03:30', '2027-03-14') returning id into cid;
  occ := ensure_occurrence(cid, '2027-03-14');
  assert (select starts_at = '2027-03-14 07:30+00' and ends_at = '2027-03-14 08:30+00'
    from occurrences where id = occ), 'Preserve duration across a skipped hour';
  update profiles set timezone = 'UTC' where id = me;

  cid := create_commitment('Pot', '19:00', '20:00', '{}', current_date + 1, '{}', 'pot', 500, partner);
  update commitments set stake_status = 'accepted' where id = cid returning invite_version into version;
  select id into occ from occurrences where commitment_id = cid;
  insert into stakes(occurrence_id, payer, amount_cents, status, payment_intent_id)
    values (occ, partner, 500, 'held', 'pi_old');
  proposal := jsonb_build_object('title','Pot', 'start','19:00', 'end','20:00', 'repeat',array[1,2,3,4,5,6,7],
    'starts_on',current_date + 1, 'stake_kind','pot', 'stake_cents',500, 'stake_partner',partner);
  perform apply_commitment_edit(cid, me, proposal);
  assert (select stake_status = 'awaiting' and invite_version <> version from commitments where id = cid),
    'Changing one-off to daily requires renewed consent';
  assert exists(select from hold_releases where payment_intent_id = 'pi_old'), 'Rebuilding lost the old hold';
  assert finish_hold_release('pi_old');
  assert not exists(select from activity where commitment_id = cid and kind = 'money');
  select invite_version into version from commitments where id = cid;
  proposal := proposal || '{"start":"18:00"}';
  perform apply_commitment_edit(cid, me, proposal, null, true);
  assert (select invite_version <> version and stake_status = 'awaiting' from commitments where id = cid),
    'A move cannot make a stale invitation valid';
  insert into commitment_edits(commitment_id, requested_by, approver, changes)
    values (cid, me, partner, proposal || '{"start":"17:00"}') returning id into request_id;
  perform apply_commitment_edit(cid, me, proposal || '{"start":"17:00"}', partner, false, request_id);
  assert (select stake_status = 'accepted' from commitments where id = cid), 'Partner already approved this edit';

  -- Use relative timestamps so this exercises both sides of the deadline at any hour.
  insert into occurrences(commitment_id, local_date, starts_at, ends_at)
    values (cid, current_date - 1, now() - interval '3 hours', now() + interval '15 minutes') returning id into occ;
  insert into participants(occurrence_id, user_id) values (occ, me);
  assert exists(select from jsonb_array_elements(day_items(current_date)) x where x->'occurrence'->>'id' = occ::text),
    'An overnight run should still be visible';
  update occurrences set ends_at = now() - interval '1 hour' where id = occ;
  assert not exists(select from jsonb_array_elements(day_items(current_date)) x where x->'occurrence'->>'id' = occ::text);
  begin
    perform record_check_in(occ, me, 'claimed', null, null);
  exception when raise_exception then
    if sqlerrm <> 'The check-in window has closed.' then raise; end if;
    deadline_rejected := true;
  end;
  assert deadline_rejected and (select result = 'open' from participants where occurrence_id = occ);
  update occurrences set ends_at = now() - interval '59 minutes' where id = occ;
  assert exists(select from jsonb_array_elements(day_items(current_date)) x where x->'occurrence'->>'id' = occ::text);
  perform record_check_in(occ, me, 'claimed', 'Done', null);
  assert (select result = 'claimed' from participants where occurrence_id = occ);
  update participants set result = 'kept' where occurrence_id = occ;

  insert into stakes(occurrence_id, payer, amount_cents, status, payment_intent_id)
    values (occ, me, 500, 'held', 'pi_kept'), (occ, partner, 500, 'pending', null);
  update occurrences set status = 'resolved' where id = occ;
  update stakes set status = 'held', payment_intent_id = 'pi_late' where occurrence_id = occ and payer = partner;
  assert (select count(*) from hold_releases where occurrence_id = occ) = 2;
  assert not exists(select from activity where kind = 'money' and occurrence_id = occ), 'No premature success message';
  assert (select status = 'held' from stakes where payment_intent_id = 'pi_kept');
  assert finish_hold_release('pi_kept');
  assert not finish_hold_release('pi_kept'), 'Duplicate webhook must be harmless';
  assert (select status = 'released' from stakes where payment_intent_id = 'pi_kept');
  assert (select count(*) from activity where kind = 'money' and occurrence_id = occ) = 1;
  assert not has_function_privilege('authenticated', 'public.finish_hold_release(text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.record_check_in(uuid,uuid,text,text,int)', 'execute');
end $$;
rollback;
