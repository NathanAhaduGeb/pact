-- Security hardening, from a review of every function, policy and grant.

-- ---------------------------------------------------------------------------
-- 1. Nobody signed out can call anything.
--    Functions are executable by PUBLIC by default, and Supabase also grants them to anon, so anyone
--    with the app's public key could call them without signing in (moves_left for any user,
--    ensure_my_days for any user, the is_partner/shares_circle helpers...). The app never calls the
--    database signed out (an invite link waits until you're in), so anon gets nothing. Signed-in
--    people get exactly the functions the app and the row level security policies use.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
alter default privileges in schema public revoke execute on functions from public, anon;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant execute on functions to service_role;

grant execute on function
  -- used by the row level security policies
  public.is_partner(uuid, uuid), public.in_circle(uuid, uuid), public.shares_circle(uuid, uuid),
  public.can_see_commitment(uuid, uuid),
  -- called by the app
  public.accept_invite(text), public.add_circle_members(uuid, uuid[]), public.circle_detail(uuid),
  public.circle_weeks(), public.create_circle(text, uuid[]),
  public.create_commitment(text, time, time, smallint[], date, uuid[], text, int, uuid, uuid, text, uuid[], text, text, text, date),
  public.create_invite(), public.day_items(date), public.delete_circle(uuid), public.ensure_my_days(uuid),
  public.invite_preview(text), public.mark_tier_seen(), public.move_occurrence(uuid, timestamptz, text),
  public.moves_left(uuid), public.my_circles(), public.my_history(int), public.my_partners(),
  public.occurrence_detail(uuid), public.partner_history(uuid, int), public.pending_confirmations(),
  public.pending_stake_invites(), public.register_push_token(text, text), public.remove_circle_member(uuid, uuid),
  public.rename_circle(uuid, text), public.send_message(uuid, uuid, text, uuid, text), public.set_circle_words(uuid, text),
  public.set_duel_count(uuid, int), public.thread_tasks(uuid, uuid), public.unregister_push_token(text),
  public.user_stats(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The relationship helpers only answer about yourself.
--    The policies need them callable, so anyone signed in could ask "are these two people friends?",
--    "is this person in that circle?" or "can they see that commitment?" about anybody. Now a signed-in
--    caller only gets an answer that involves them; the server (no user) still gets every answer.
--    sees_commitment is the unrestricted check, for the one place that asks about someone else.
-- ---------------------------------------------------------------------------
create or replace function public.is_partner(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() is null or auth.uid() in (a, b))
     and exists (select 1 from partnerships where user_a = least(a, b) and user_b = greatest(a, b));
$$;

create or replace function public.shares_circle(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() is null or auth.uid() in (a, b))
     and exists (
       select 1 from circle_members x join circle_members y on y.circle_id = x.circle_id
       where x.user_id = a and y.user_id = b);
$$;

create or replace function public.in_circle(p_circle uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() is null or u = auth.uid())
     and exists (select 1 from circle_members where circle_id = p_circle and user_id = u);
$$;

create or replace function public.sees_commitment(c uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from commitments where id = c and (owner = u or stake_partner = u or verifier = u))
      or exists (select 1 from commitment_viewers where commitment_id = c and viewer = u)
      or exists (select 1 from commitment_circles cc join circle_members m on m.circle_id = cc.circle_id
                 where cc.commitment_id = c and m.user_id = u);
$$;
revoke execute on function public.sees_commitment(uuid, uuid) from public, anon, authenticated;

create or replace function public.can_see_commitment(c uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() is null or u = auth.uid()) and sees_commitment(c, u);
$$;

-- thread_tasks asks whether the friend can see my commitments, so it uses the unrestricted check.
create or replace function public.thread_tasks(p_with uuid default null, p_circle uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(t order by t ->> 'starts_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'occurrence_id', o.id, 'title', c.title, 'owner', c.owner, 'owner_name', p.display_name,
      'starts_at', o.starts_at, 'ends_at', o.ends_at, 'result', pa.result) as t
    from occurrences o
    join commitments c on c.id = o.commitment_id
    join profiles p on p.id = c.owner
    left join participants pa on pa.occurrence_id = o.id and pa.user_id = c.owner
    where o.status <> 'moved'
      and o.starts_at > now() - interval '36 hours'
      and o.starts_at < now() + interval '18 hours'
      and (
        (p_with is not null and p_with <> auth.uid() and is_partner(auth.uid(), p_with) and (
          (c.owner = p_with and sees_commitment(c.id, auth.uid()))
          or (c.owner = auth.uid() and sees_commitment(c.id, p_with))))
        or (p_circle is not null and in_circle(p_circle, auth.uid())
          and exists (select 1 from commitment_circles cc where cc.commitment_id = c.id and cc.circle_id = p_circle))
      )
    order by o.starts_at desc
    limit 20
  ) x;
$$;

-- Your own moves left. Anyone else's (a viewer opening your commitment) reads 0; the app only shows
-- the number to the owner. The server still gets the real count for anyone.
create or replace function public.moves_left(p_user uuid default auth.uid()) returns int
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is not null and p_user is distinct from auth.uid() then 0 else greatest(0, 4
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
  )::int end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Limits, so one account can't flood others or fill the database.
-- ---------------------------------------------------------------------------

-- The old "cheer" call skipped the 3-messages-a-day rule and isn't used any more: messages replaced it.
drop function if exists public.send_cheer(uuid, text, uuid);

-- Names: the app keeps them to 40; the database now refuses anything over 60 (sign in with Apple or
-- Google can bring a long full name, which is cut to fit rather than failing the sign-up).
update public.profiles set display_name = left(display_name, 60) where char_length(display_name) > 60;
alter table public.profiles add constraint profiles_display_name_length check (char_length(display_name) <= 60);
alter table public.profiles add constraint profiles_notify_size check (octet_length(notify::text) <= 200);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tones text[] := array['slate', 'clay', 'sage'];
  name text := left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 60);
begin
  insert into public.profiles (id, display_name, tone)
  values (new.id, name, tones[1 + floor(random() * 3)::int]);
  return new;
end $$;

-- Time zones: only real named zones. Postgres also accepts made-up POSIX zones like "abc+3", which
-- the reminder code can't format, so one of those stopped reminders for everyone.
create or replace function public.check_timezone() returns trigger
language plpgsql set search_path = public as $$
begin
  if char_length(new.timezone) > 64
     or new.timezone like 'posix%' or new.timezone like 'right/%' or new.timezone in ('Factory', 'localtime')
     or not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'That time zone isn’t one we know.';
  end if;
  return new;
end $$;
update public.profiles set timezone = 'UTC'
where timezone like 'posix%' or timezone like 'right/%' or timezone in ('Factory', 'localtime')
   or timezone not in (select name from pg_timezone_names);

-- Invites: 50 a day is plenty for anyone.
create or replace function public.create_invite() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if (select count(*) from invites where inviter = auth.uid() and created_at > now() - interval '1 day') >= 50 then
    raise exception 'That’s a lot of invites today. Try again tomorrow.';
  end if;
  insert into invites (inviter) values (auth.uid()) returning code into c;
  return c;
end $$;

-- Push tokens: a phone's token belongs to whoever signed in on it last; each person keeps their 10
-- most recent phones.
create or replace function public.register_push_token(p_token text, p_platform text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into push_tokens (token, user_id, platform) values (p_token, auth.uid(), p_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
  delete from push_tokens where user_id = auth.uid() and token not in (
    select token from push_tokens where user_id = auth.uid() order by updated_at desc limit 10);
end $$;

-- Circles hold up to 30 people when they're made, as when people are added later.
create or replace function public.create_circle(p_name text, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  cid uuid;
  m uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if char_length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Give the circle a name.'; end if;
  if cardinality(coalesce(p_members, '{}')) = 0 then raise exception 'Add at least one partner.'; end if;
  if cardinality(p_members) > 29 then raise exception 'Circles hold up to 30 people.'; end if;
  if (select count(*) from circles where owner = me) >= 20 then raise exception 'That''s a lot of circles. Remove one first.'; end if;
  foreach m in array p_members loop
    if not is_partner(me, m) then raise exception 'You can only add your partners.'; end if;
  end loop;
  insert into circles (name, owner) values (trim(p_name), me) returning id into cid;
  insert into circle_members (circle_id, user_id)
  select cid, x from (select me as x union select unnest(p_members)) t on conflict do nothing;
  insert into activity (recipient, actor, kind, circle_id, title, body)
  select x, me, 'circle', cid, trim(p_name), 'added you to “' || trim(p_name) || '”'
  from (select distinct unnest(p_members) as x) d where x <> me;
  return cid;
end $$;

-- History: a friend's goes back at most 90 days; your own at most 5000 runs.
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
    and o.local_date > (now() at time zone p.timezone)::date - least(greatest(coalesce(p_days, 14), 1), 90);
$$;

create or replace function public.my_history(p_limit int default 40) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by (row ->> 'starts_at') desc), '[]'::jsonb) from (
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
    order by o.starts_at desc
    limit least(greatest(coalesce(p_limit, 40), 1), 5000)
  ) t;
$$;

-- Messages: on top of 3 a day (replies to tasks are free), a flood guard no real conversation meets:
-- 30 messages in 10 minutes.
create or replace function public.send_message(
  p_with uuid, p_circle uuid, p_body text, p_occurrence uuid default null, p_image text default null
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  b text := trim(coalesce(p_body, ''));
  t text;
  tz text;
  used int;
  circle_name text;
  new_id uuid;
  what text;
begin
  if me is null then raise exception 'Sign in again to send that.'; end if;
  if (p_with is null) = (p_circle is null) then raise exception 'Pick who it’s for.'; end if;
  if p_with is not null and (p_with = me or not is_partner(me, p_with)) then
    raise exception 'You can only message your friends.';
  end if;
  if p_circle is not null then
    if not in_circle(p_circle, me) then raise exception 'You’re not in this circle any more.'; end if;
    select name into circle_name from circles where id = p_circle;
  end if;
  if (select count(*) from messages where sender = me and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'That’s a lot of messages. Give it a few minutes.';
  end if;
  if p_image is not null then
    -- Only a photo I uploaded, and only once.
    if p_image !~ ('^' || me::text || '/[A-Za-z0-9_-]+\.jpg$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'message-images' and o.name = p_image)
       or exists (select 1 from messages where image_path = p_image) then
      raise exception 'That photo didn’t upload. Try again.';
    end if;
  end if;
  if char_length(b) = 0 and p_image is null then raise exception 'Write something first.'; end if;
  if char_length(b) > 280 then raise exception 'Keep it under 280 characters.'; end if;

  if p_occurrence is not null then
    select x.v ->> 'title' into t from jsonb_array_elements(thread_tasks(p_with, p_circle)) as x(v)
    where (x.v ->> 'occurrence_id')::uuid = p_occurrence;
    if t is null then raise exception 'That task can’t be answered here any more.'; end if;
  else
    select coalesce(timezone, 'UTC') into tz from profiles where id = me;
    select count(*) into used from messages m
    where m.sender = me and m.task_title is null
      and (case when p_with is not null then m.recipient = p_with else m.circle_id = p_circle end)
      and (m.created_at at time zone tz)::date = (now() at time zone tz)::date;
    if used >= 3 then
      raise exception 'That’s your 3 messages here for today. You can still reply to a task.';
    end if;
  end if;

  insert into messages (sender, recipient, circle_id, occurrence_id, task_title, body, image_path)
  values (me, p_with, p_circle, p_occurrence, t, b, p_image)
  returning id into new_id;

  -- Into Activity (and so a push): the friend, or everyone else in the circle.
  what := case when p_image is not null then 'a photo' else 'a message' end;
  if p_with is not null then
    insert into activity (recipient, actor, kind, occurrence_id, title, body, note)
    values (p_with, me, 'msg', p_occurrence, t,
            case when t is null then 'sent you ' || what
                 when p_image is not null then 'sent a photo about “' || t || '”'
                 else 'replied about “' || t || '”' end,
            nullif(b, ''));
  else
    insert into activity (recipient, actor, kind, circle_id, occurrence_id, title, body, note)
    select m.user_id, me, 'msg', p_circle, p_occurrence, t,
           case when t is null and p_image is not null then 'sent a photo to ' || circle_name
                when t is null then 'wrote in ' || circle_name
                when p_image is not null then 'sent a photo about “' || t || '” in ' || circle_name
                else 'replied about “' || t || '” in ' || circle_name end,
           nullif(b, '')
    from circle_members m where m.circle_id = p_circle and m.user_id <> me;
  end if;
  return new_id;
end $$;

-- Photos: at most 50 uploads a day each, so storage can't be filled up. (Counted in a function, so
-- the upload policy doesn't query its own table through row level security.)
create or replace function public.my_photo_uploads_today() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from storage.objects
  where bucket_id = 'message-images' and (storage.foldername(name))[1] = auth.uid()::text
    and created_at > now() - interval '1 day';
$$;
revoke execute on function public.my_photo_uploads_today() from public, anon;
grant execute on function public.my_photo_uploads_today() to authenticated;

drop policy if exists "upload my message photos" on storage.objects;
create policy "upload my message photos" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'message-images'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.my_photo_uploads_today() < 50
  );

-- ---------------------------------------------------------------------------
-- 4. Ending a friendship ends what it shared.
--    Before, someone you were no longer friends with still saw every commitment you'd shared with
--    them. Money and duels keep their partner (stake_partner / verifier) until those are settled.
-- ---------------------------------------------------------------------------
create or replace function public.on_partnership_end() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from commitment_viewers cv using commitments c
  where cv.commitment_id = c.id
    and ((c.owner = old.user_a and cv.viewer = old.user_b) or (c.owner = old.user_b and cv.viewer = old.user_a));
  return null;
end $$;
revoke execute on function public.on_partnership_end() from public, anon, authenticated;

drop trigger if exists partnership_end on public.partnerships;
create trigger partnership_end after delete on public.partnerships
for each row execute function public.on_partnership_end();
