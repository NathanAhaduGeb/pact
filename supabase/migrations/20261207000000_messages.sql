-- Messages: a thread with each friend and one in each circle.
-- Not a full chat. Replying to a task (a run of a commitment the thread can see) is always allowed;
-- anything else is capped at 3 messages a day per thread, by the sender's own calendar.

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references public.profiles on delete cascade,
  recipient uuid references public.profiles on delete cascade, -- a friend thread...
  circle_id uuid references public.circles on delete cascade,  -- ...or a circle thread
  occurrence_id uuid references public.occurrences on delete set null, -- the task it answers
  task_title text, -- set on every reply, so it still reads right (and counts as a reply) if the task goes
  body text not null check (char_length(body) between 1 and 280),
  created_at timestamptz not null default now(),
  check ((recipient is null) <> (circle_id is null))
);
create index on public.messages (sender, recipient, created_at desc);
create index on public.messages (recipient, sender, created_at desc);
create index on public.messages (circle_id, created_at desc);

alter table public.messages enable row level security;
create policy "see my threads" on public.messages for select
  using (sender = auth.uid() or recipient = auth.uid() or (circle_id is not null and in_circle(circle_id, auth.uid())));

-- Reads only; every write goes through send_message.
grant select on public.messages to authenticated;
grant all on public.messages to service_role;

-- What a thread can reply to: runs from the last day and a half up to the next 18 hours.
-- A friend thread: their commitments I can see, and mine they can see. A circle: what's shared with it.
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
          (c.owner = p_with and can_see_commitment(c.id, auth.uid()))
          or (c.owner = auth.uid() and can_see_commitment(c.id, p_with))))
        or (p_circle is not null and in_circle(p_circle, auth.uid())
          and exists (select 1 from commitment_circles cc where cc.commitment_id = c.id and cc.circle_id = p_circle))
      )
    order by o.starts_at desc
    limit 20
  ) x;
$$;

-- Send to a friend (p_with) or a circle (p_circle). With p_occurrence it's a reply to that task.
create or replace function public.send_message(p_with uuid, p_circle uuid, p_body text, p_occurrence uuid default null)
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
  if char_length(b) = 0 then raise exception 'Write something first.'; end if;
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

  insert into messages (sender, recipient, circle_id, occurrence_id, task_title, body)
  values (me, p_with, p_circle, p_occurrence, t, b)
  returning id into new_id;

  -- Into Activity (and so a push): the friend, or everyone else in the circle.
  if p_with is not null then
    insert into activity (recipient, actor, kind, occurrence_id, title, body, note)
    values (p_with, me, 'msg', p_occurrence, t,
            case when t is null then 'sent you a message' else 'replied about “' || t || '”' end, b);
  else
    insert into activity (recipient, actor, kind, circle_id, occurrence_id, title, body, note)
    select m.user_id, me, 'msg', p_circle, p_occurrence, t,
           case when t is null then 'wrote in ' || circle_name else 'replied about “' || t || '” in ' || circle_name end, b
    from circle_members m where m.circle_id = p_circle and m.user_id <> me;
  end if;
  return new_id;
end $$;

revoke execute on function public.thread_tasks(uuid, uuid), public.send_message(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.thread_tasks(uuid, uuid), public.send_message(uuid, uuid, text, uuid) to authenticated;
