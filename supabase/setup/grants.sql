-- Table permissions for the bot and the dashboard.
-- Newer Supabase projects do not hand these out automatically for tables made in the
-- SQL editor. Safe to run more than once.

grant usage on schema public to service_role, authenticated;

-- The bot (service role) reads and writes everything.
grant select, insert, update, delete on public.leads, public.messages, public.bot_knowledge, public.staff to service_role;

-- Dashboard users. The row-level rules still limit these to people listed in staff.
grant select, update on public.leads to authenticated;
grant select on public.messages to authenticated;
grant select, insert, update on public.bot_knowledge to authenticated;
grant select on public.staff to authenticated;
