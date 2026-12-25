-- Photos in messages. A message can carry one photo, with or without text. A photo replying to a
-- task is free like any reply; otherwise it counts toward the 3 a day like any message.
--
-- Photos live in the private "message-images" bucket at <sender id>/<name>_<width>x<height>.jpg (the
-- size lets the app lay the photo out before it loads). Anyone can upload only into their own folder,
-- and can see a photo only if they can see a message that carries it.

alter table public.messages add column image_path text;
create index on public.messages (image_path) where image_path is not null;

-- Text is optional when there's a photo.
alter table public.messages drop constraint messages_body_check;
alter table public.messages add constraint messages_body_check
  check (char_length(body) <= 280 and (char_length(body) >= 1 or image_path is not null));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-images', 'message-images', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

create policy "upload my message photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'message-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- messages has its own RLS, so the subquery only finds messages in my threads. (messages has no
-- column called name, so `name` here is the photo's.)
create policy "see photos in my threads" on storage.objects for select to authenticated
  using (
    bucket_id = 'message-images'
    and ((storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from public.messages m where m.image_path = name))
  );

-- If a send fails after the upload, the app removes the orphaned photo.
create policy "remove my unsent photos" on storage.objects for delete to authenticated
  using (
    bucket_id = 'message-images'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (select 1 from public.messages m where m.image_path = name)
  );

-- send_message gains p_image. The old 4-argument version goes, or calls without p_image would match
-- both and fail.
drop function public.send_message(uuid, uuid, text, uuid);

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

revoke execute on function public.send_message(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function public.send_message(uuid, uuid, text, uuid, text) to authenticated;
