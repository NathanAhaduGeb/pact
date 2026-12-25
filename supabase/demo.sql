-- The demo account, for App Review and for trying the app as a "real" user.
--   Email:    appreview@example.com   (example.com is reserved: no mail ever reaches it, and the
--                                       app asks this address for a password instead of a code)
--   Password: replace DEMO-PASSWORD below before running. It's what you give Apple in App Store
--             Connect (App Information > App Review > Sign-in required).
--
-- It gets three partners (Sam, Priya, Marcus), a circle (Gym crew), two weeks of kept and missed
-- history on both sides, a counting duel with Sam, a duel invite from Priya, a few notes in
-- Activity, and messages with each friend and in Gym crew. Run it in the Supabase SQL editor after
-- the migrations (including 20261207000000_messages and 20261208000000_circle_weeks_and_settings).
--
-- Safe to re-run: it deletes the four demo people and everything of theirs, then makes them again.
-- History is the 14 days before the day you run it, so re-run it before each App Review submission.
do $$
declare
  demo uuid := '0d3e0000-0000-4000-8000-000000000001';
  sam uuid := '0d3e0000-0000-4000-8000-000000000002';
  priya uuid := '0d3e0000-0000-4000-8000-000000000003';
  marcus uuid := '0d3e0000-0000-4000-8000-000000000004';
  tz text := 'America/Los_Angeles';
  today date := (now() at time zone 'America/Los_Angeles')::date;
  u record;
  c record;
  cid uuid;
  occ uuid;
  gym uuid;
  d date;
  k int;
  sam_gym uuid;
  demo_read uuid;
  priya_study uuid;
  marcus_guitar uuid;
begin
  -- Their commitments go first. Deleting a person sets stake_partner to null on any duel or pot with
  -- them in it, and a duel without a partner breaks the commitments check (the re-run error).
  delete from public.commitments where owner in (demo, sam, priya, marcus);
  update public.commitments
  set stake_kind = 'none', stake_cents = 0, stake_status = 'none', stake_partner = null,
      duel_mode = null, duel_unit = null, duel_side = null, duel_terms = null
  where stake_partner in (demo, sam, priya, marcus);
  delete from auth.users where id in (demo, sam, priya, marcus); -- cascades to everything else of theirs

  -- People. Only the demo account has a password; the partners exist to be seen, not signed into.
  for u in select * from (values
      (demo, 'appreview@example.com', 'Jordan Lee', 'slate'),
      (sam, 'sam.demo@example.com', 'Sam Carter', 'sage'),
      (priya, 'priya.demo@example.com', 'Priya Shah', 'clay'),
      (marcus, 'marcus.demo@example.com', 'Marcus Bell', 'slate')) v(id, email, name, tone)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change, email_change_token_new)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
            case when u.id = demo then extensions.crypt('DEMO-PASSWORD', extensions.gen_salt('bf')) else '' end,
            now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', u.name),
            now() - interval '40 days', now(), '', '', '', '');
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
            'email', now(), now(), now());
    -- The profile itself comes from the on_auth_user_created trigger, named from full_name.
    update public.profiles set tone = u.tone, timezone = tz where id = u.id;
  end loop;

  insert into public.partnerships (user_a, user_b)
  select least(demo, x), greatest(demo, x) from unnest(array[sam, priya, marcus]) x;
  insert into public.partnerships (user_a, user_b) values (least(sam, priya), greatest(sam, priya));

  insert into public.circles (name, owner) values ('Gym crew', demo) returning id into gym;
  insert into public.circle_members (circle_id, user_id) values (gym, demo), (gym, sam), (gym, priya);

  -- Everyday commitments, who sees them, and how often each person keeps them (percent).
  for c in select * from (values
      (demo, 'Read 30 pages', '21:00'::time, '21:45'::time, '{1,2,3,4,5,6,7}'::smallint[], array[sam, priya], false, 90),
      (demo, 'Morning run', '07:00'::time, '07:45'::time, '{1,2,3,4,5}'::smallint[], array[]::uuid[], true, 85),
      (sam, 'Gym', '18:00'::time, '19:30'::time, '{1,2,3,4,5,6}'::smallint[], array[demo], true, 95),
      (priya, 'Study for finals', '19:00'::time, '21:00'::time, '{1,2,3,4,5,6,7}'::smallint[], array[demo], false, 80),
      (marcus, 'Practice guitar', '20:00'::time, '20:30'::time, '{1,3,5}'::smallint[], array[demo], false, 60)
    ) v(owner, title, s, e, days, viewers, in_gym, rate)
  loop
    insert into public.commitments (owner, title, start_time, end_time, repeat_days, starts_on, created_at)
    values (c.owner, c.title, c.s, c.e, c.days, today - 30, now() - interval '30 days')
    returning id into cid;
    insert into public.commitment_viewers (commitment_id, viewer) select cid, x from unnest(c.viewers) x;
    if c.in_gym then insert into public.commitment_circles (commitment_id, circle_id) values (cid, gym); end if;

    -- The last two weeks, already settled. The demo account's last week is all kept, for a streak.
    for k in 1..14 loop
      d := today - k;
      continue when not (extract(isodow from d)::smallint = any (c.days));
      insert into public.occurrences (commitment_id, local_date, starts_at, ends_at, status, resolved_at, created_at)
      values (cid, d, (d + c.s) at time zone tz, (d + c.e) at time zone tz, 'resolved', (d + c.e) at time zone tz,
              (d - 1)::timestamp at time zone tz)
      returning id into occ;
      insert into public.participants (occurrence_id, user_id, result, checked_at)
      values (occ, c.owner,
              case when c.owner = demo and k <= 7 then 'kept'
                   when abs(hashtext(cid::text || d::text)) % 100 < c.rate then 'kept'
                   else 'missed' end,
              (d + c.e) at time zone tz - interval '10 minutes');
    end loop;
  end loop;

  -- A counting duel with Sam every day at noon (most push-ups wins, the winner gets a coffee)...
  insert into public.commitments (owner, title, start_time, end_time, repeat_days, starts_on, stake_kind, stake_partner,
                                  stake_status, duel_mode, duel_unit, duel_side, duel_terms)
  values (demo, 'Push-ups', '12:00', '13:00', '{1,2,3,4,5,6,7}', today, 'duel', sam, 'accepted', 'count', 'push-ups', 'winner', 'Coffee')
  returning id into cid;
  insert into public.commitment_viewers (commitment_id, viewer) values (cid, sam);

  -- ...and a duel invite from Priya, waiting on Today for an answer.
  insert into public.commitments (owner, title, start_time, end_time, repeat_days, starts_on, stake_kind, stake_partner,
                                  stake_status, duel_mode, duel_unit, duel_side, duel_terms)
  values (priya, 'Read before bed', '22:00', '22:30', '{1,2,3,4,5,6,7}', today, 'duel', demo, 'awaiting', 'count', 'pages', 'loser', 'The coffee bill')
  returning id into cid;
  insert into public.commitment_viewers (commitment_id, viewer) values (cid, demo);
  insert into public.activity (recipient, actor, kind, commitment_id, title, body)
  values (demo, priya, 'stake_invite', cid, 'Read before bed', 'challenged you: most pages wins, “Read before bed”');

  -- Badges from the history, today's and tomorrow's runs for everyone.
  for u in select x as id from unnest(array[demo, sam, priya, marcus]) x loop
    perform public.refresh_tier(u.id);
    perform public.ensure_my_days(u.id);
  end loop;
  update public.profiles set tier_seen = tier where id in (demo, sam, priya, marcus);
  delete from public.activity where kind = 'badge' and recipient in (demo, sam, priya, marcus);

  -- A few things in Activity.
  insert into public.activity (recipient, actor, kind, title, body, note, created_at) values
    (demo, sam, 'msg', null, 'sent you a note', 'Proud of you. Keep the streak going!', now() - interval '3 hours'),
    (demo, priya, 'kept', 'Study for finals', 'kept “Study for finals”', null, now() - interval '20 hours'),
    (demo, marcus, 'missed', 'Practice guitar', 'missed “Practice guitar”', 'Long day at work. Back at it tomorrow.', now() - interval '26 hours');

  -- Messages. Replies point at a recent run and carry its title; the rest are the 3-a-day kind.
  -- Jordan's own 3-a-day messages are all over a day old, so a tester has all 3 to send today.
  select o.id into sam_gym from public.occurrences o join public.commitments cm on cm.id = o.commitment_id
    where cm.owner = sam and cm.title = 'Gym' and o.starts_at < now() order by o.starts_at desc limit 1;
  select o.id into demo_read from public.occurrences o join public.commitments cm on cm.id = o.commitment_id
    where cm.owner = demo and cm.title = 'Read 30 pages' and o.starts_at < now() order by o.starts_at desc limit 1;
  select o.id into priya_study from public.occurrences o join public.commitments cm on cm.id = o.commitment_id
    where cm.owner = priya and cm.title = 'Study for finals' and o.starts_at < now() order by o.starts_at desc limit 1;
  select o.id into marcus_guitar from public.occurrences o join public.commitments cm on cm.id = o.commitment_id
    where cm.owner = marcus and cm.title = 'Practice guitar' and o.starts_at < now() order by o.starts_at desc limit 1;

  insert into public.messages (sender, recipient, circle_id, occurrence_id, task_title, body, created_at) values
    -- Sam
    (sam, demo, null, demo_read, 'Read 30 pages', 'Seven nights in a row. Who even are you?', now() - interval '30 hours'),
    (demo, sam, null, null, null, 'Someone has to keep up with you', now() - interval '29 hours'),
    (demo, sam, null, sam_gym, 'Gym', 'Leg day? You’ll be walking funny tomorrow', now() - interval '26 hours'),
    (sam, demo, null, null, null, 'Coffee’s on you when I win the push-ups again', now() - interval '5 hours'),
    -- Priya
    (priya, demo, null, null, null, 'Finals are killing me. Keep me honest tonight?', now() - interval '32 hours'),
    (demo, priya, null, priya_study, 'Study for finals', 'You’ve got this. Phone in the other room!', now() - interval '31 hours'),
    (priya, demo, null, null, null, 'Also, accept my reading duel 👀', now() - interval '3 hours'),
    -- Marcus
    (marcus, demo, null, null, null, 'Rough week. Guitar tonight for sure though', now() - interval '28 hours'),
    (demo, marcus, null, marcus_guitar, 'Practice guitar', 'Play me something once you’ve nailed it', now() - interval '27 hours'),
    -- Gym crew
    (sam, null, gym, null, null, 'Who’s in for Saturday morning?', now() - interval '50 hours'),
    (priya, null, gym, null, null, 'Me, if it’s after 10', now() - interval '49 hours'),
    (demo, null, gym, sam_gym, 'Gym', 'Saw you kept Gym again. Show-off.', now() - interval '25 hours'),
    (sam, null, gym, null, null, 'Somebody has to set the bar', now() - interval '24 hours');

  -- Gym crew's words for this week, from whoever led it last week (the circle card in Ledger).
  insert into public.circle_words (circle_id, week, author, words)
  select gym, public.circle_week(gym), l, 'Nobody skips leg day.'
  from (select public.circle_leader(gym, public.circle_week(gym, 1)) as l) x
  where l is not null;
end $$;
