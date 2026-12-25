-- Accounts created before the on_auth_user_created trigger existed have no profile row,
-- so saving a name updated nothing and the app kept asking for it.
insert into public.profiles (id, display_name)
select u.id, coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')
from auth.users u
on conflict (id) do nothing;
