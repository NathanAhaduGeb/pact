-- Fixes on top of the init schema.

-- Partners and circle-mates could read each other's Stripe customer id.
-- Signed-in people can read every profile column they can see except that one.
revoke select on public.profiles from anon, authenticated;
grant select (id, display_name, tone, timezone, has_payment_method, push_enabled, tier, tier_seen, created_at)
  on public.profiles to authenticated;

-- One time zone Postgres doesn't know made `at time zone` fail inside the cron loops
-- (ensure_all_days, refresh_all_tiers), stopping them for everyone. Refuse it at the door.
create or replace function public.check_timezone() returns trigger
language plpgsql set search_path = public as $$
begin
  perform now() at time zone new.timezone; -- raises on an unknown zone
  return new;
end $$;

create trigger profiles_check_timezone before insert or update of timezone on public.profiles
for each row execute function public.check_timezone();

-- Moves count in the week they were made (resolved_at), not the week the occurrence was created.
create or replace function public.moves_left(p_user uuid default auth.uid()) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, 4 - count(*))::int
  from occurrences o
  join commitments c on c.id = o.commitment_id
  join profiles p on p.id = c.owner
  where c.owner = p_user
    and o.status = 'moved'
    and date_trunc('week', o.resolved_at at time zone p.timezone) = date_trunc('week', now() at time zone p.timezone);
$$;

-- A cheer could name any occurrence, and its title went to the recipient. Only ones you can see.
create or replace function public.send_cheer(p_to uuid, p_message text, p_occurrence uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not (is_partner(auth.uid(), p_to) or shares_circle(auth.uid(), p_to)) or p_to = auth.uid() then
    raise exception 'You can only cheer on your partners and circles.';
  end if;
  if char_length(trim(p_message)) = 0 or char_length(p_message) > 280 then raise exception 'Write a short message.'; end if;
  if p_occurrence is not null then
    select c.title into t from occurrences o join commitments c on c.id = o.commitment_id
    where o.id = p_occurrence and can_see_commitment(c.id, auth.uid());
    if t is null then raise exception 'Not found'; end if;
  end if;
  insert into activity (recipient, actor, kind, occurrence_id, title, body, note)
  values (p_to, auth.uid(), 'msg', p_occurrence, t,
          case when t is null then 'sent you a note' else 'cheered you on for “' || t || '”' end, trim(p_message));
end $$;
