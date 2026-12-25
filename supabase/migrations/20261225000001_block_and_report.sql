-- Blocking someone, and reporting a person or a message.

create table public.blocks (
  blocker uuid not null references public.profiles on delete cascade,
  blocked uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);
alter table public.blocks enable row level security;
create policy "see who I blocked" on public.blocks for select using (blocker = auth.uid());
create policy "unblock" on public.blocks for delete using (blocker = auth.uid());
grant select, delete on public.blocks to authenticated;
grant all on public.blocks to service_role;

-- Read these in the Supabase table editor. The message is copied, so it's still there if the message
-- or the account goes. Nobody can read reports from the app.
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid references public.profiles on delete set null,
  reported uuid references public.profiles on delete set null,
  reported_name text not null,
  reason text not null check (char_length(reason) between 1 and 40),
  message_id uuid, -- no reference: the message may be deleted
  message_body text,
  message_image text, -- its path in the message-images bucket
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index on public.reports (created_at) where handled_at is null;
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
grant all on public.reports to service_role;

-- Ends the friendship (which takes you both off each other's money and duels), takes them out of
-- circles you started, and stops new invites between you.
create function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  ci uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_user = me or not exists (select 1 from profiles where id = p_user) then raise exception 'Not found'; end if;
  insert into blocks (blocker, blocked) values (me, p_user) on conflict do nothing;
  delete from partnerships where user_a = least(me, p_user) and user_b = greatest(me, p_user);
  for ci in select m.circle_id from circle_members m join circles c on c.id = m.circle_id where m.user_id = p_user and c.owner = me loop
    perform remove_circle_member(ci, p_user);
  end loop;
end $$;

-- Names for the list in Settings: a blocked person's profile isn't visible any more.
create function public.my_blocks() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'display_name', p.display_name, 'tone', p.tone) order by p.display_name), '[]'::jsonb)
  from blocks b join profiles p on p.id = b.blocked where b.blocker = auth.uid();
$$;

-- p_message: one they sent, in a thread of mine. Without it, the report is about the person.
create function public.report_user(p_user uuid, p_reason text, p_message uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  m messages;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if char_length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Pick a reason.'; end if;
  if (select count(*) from reports where reporter = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'That’s a lot of reports today. Try again tomorrow.';
  end if;
  if p_message is not null then
    select * into m from messages where id = p_message and sender = p_user
      and (recipient = me or (circle_id is not null and in_circle(circle_id, me)));
    if not found then raise exception 'That message isn’t there any more.'; end if;
  elsif p_user = me or not (is_partner(me, p_user) or shares_circle(me, p_user)) then
    raise exception 'Not found';
  end if;
  insert into reports (reporter, reported, reported_name, reason, message_id, message_body, message_image)
  select me, p.id, p.display_name, left(trim(p_reason), 40), m.id, m.body, m.image_path from profiles p where p.id = p_user;
end $$;

revoke execute on function public.block_user(uuid), public.my_blocks(), public.report_user(uuid, text, uuid) from public, anon;
grant execute on function public.block_user(uuid), public.my_blocks(), public.report_user(uuid, text, uuid) to authenticated;

-- In a circle you're both in, you don't see their messages...
drop policy "see my threads" on public.messages;
create policy "see my threads" on public.messages for select using (
  (sender = auth.uid() or recipient = auth.uid() or (circle_id is not null and in_circle(circle_id, auth.uid())))
  and not exists (select 1 from public.blocks b where b.blocker = auth.uid() and b.blocked = sender));

-- ...and nothing they do reaches your Activity or your phone.
create function public.skip_blocked_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from blocks where blocker = new.recipient and blocked = new.actor) then return null; end if;
  return new;
end $$;
revoke execute on function public.skip_blocked_activity() from public, anon, authenticated;
create trigger skip_blocked_activity before insert on public.activity
for each row execute function public.skip_blocked_activity();

create or replace function public.accept_invite(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv invites;
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into inv from invites where code = lower(trim(p_code)) for update;
  -- Someone they blocked is told the same as anyone with a bad link.
  if not found or exists (select 1 from blocks where blocker = inv.inviter and blocked = me) then
    raise exception 'That invite link isn''t valid.';
  end if;
  if exists (select 1 from blocks where blocker = me and blocked = inv.inviter) then
    raise exception 'You blocked this person. Unblock them in Settings first.';
  end if;
  if inv.inviter = me then raise exception 'That''s your own invite. Send it to someone else.'; end if;
  -- Opening it again is fine while you're still friends, but a used link can't undo being removed.
  if inv.accepted_by is not null and (inv.accepted_by <> me or not is_partner(me, inv.inviter)) then
    raise exception 'This invite has already been used.';
  end if;
  update invites set accepted_by = me, accepted_at = now() where code = inv.code;
  insert into partnerships (user_a, user_b)
  values (least(me, inv.inviter), greatest(me, inv.inviter))
  on conflict do nothing;
  return inv.inviter;
end $$;
