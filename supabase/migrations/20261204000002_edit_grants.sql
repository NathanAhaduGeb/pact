-- api_grants (20261203000000) only covered tables that existed then, so the app couldn't read
-- commitment_edits ("permission denied", which broke the Today screen) and edit-commitment couldn't
-- write it. Row level security still decides which rows anyone sees.
grant select on public.commitment_edits to authenticated;
grant all on public.commitment_edits to service_role;

-- And for tables added later, the same access api_grants gives the existing ones.
alter default privileges in schema public grant select on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
