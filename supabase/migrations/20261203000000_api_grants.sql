-- Newer Supabase projects don't give the API roles any table access by default.
-- Without this every read failed: the app saw no profile and kept asking for a name.
-- Row level security (enabled on every table) still decides which rows anyone sees.
grant usage on schema public to authenticated, service_role;
grant select on all tables in schema public to authenticated;
grant delete on public.partnerships, public.invites to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
