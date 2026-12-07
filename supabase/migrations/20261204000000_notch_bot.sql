-- Studio Notch WhatsApp bot: tables, access rules and the reply lock.
-- Run once on an empty Supabase project (SQL Editor, or as a migration).

create table public.leads (
  id               bigint generated always as identity primary key,
  phone            text not null unique,
  name             text not null default '',
  interest         text not null default '',
  source           text not null default '',
  sheet_row        text,
  status           text not null default 'new',
  bot_paused       boolean not null default false,
  opted_out        boolean not null default false,
  followups_sent   integer not null default 0,
  first_contact_at timestamptz,
  last_outbound_at timestamptz,
  last_inbound_at  timestamptz,
  budget           text not null default '',
  timeline         text not null default '',
  location         text not null default '',
  summary          text not null default '',
  -- id of the newest customer message the bot has already answered
  answered_upto    bigint not null default 0,
  -- set while one function run is writing a reply for this lead
  reply_lock_until timestamptz,
  created_at       timestamptz not null default now()
);

create table public.messages (
  id         bigint generated always as identity primary key,
  lead_id    bigint not null references public.leads (id) on delete cascade,
  direction  text not null check (direction in ('in', 'out')),
  body       text not null,
  wa_id      text unique,
  created_at timestamptz not null default now()
);

create index messages_lead on public.messages (lead_id, id);

-- Showroom information the bot answers from. A row with key 'showroom' replaces the
-- copy bundled with the function, so it can be edited from the dashboard.
create table public.bot_knowledge (
  key        text primary key,
  body       text not null,
  updated_at timestamptz not null default now()
);

-- People allowed to see leads and chats in the dashboard. Add a row per salesperson
-- after they sign up: insert into public.staff (user_id, name) values ('<auth user id>', 'Name');
create table public.staff (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  name       text not null default '',
  created_at timestamptz not null default now()
);

-- ---- access rules -------------------------------------------------------------------
-- The bot uses the service role, which bypasses these rules. Dashboard users only get
-- in if they are listed in staff, so signing up alone shows nothing.

alter table public.leads enable row level security;
alter table public.messages enable row level security;
alter table public.bot_knowledge enable row level security;
alter table public.staff enable row level security;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = (select auth.uid()));
$$;

revoke execute on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

create policy "staff read leads" on public.leads
  for select to authenticated using (public.is_staff());
create policy "staff update leads" on public.leads
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy "staff read messages" on public.messages
  for select to authenticated using (public.is_staff());

create policy "staff read knowledge" on public.bot_knowledge
  for select to authenticated using (public.is_staff());
create policy "staff add knowledge" on public.bot_knowledge
  for insert to authenticated with check (public.is_staff());
create policy "staff edit knowledge" on public.bot_knowledge
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy "see own staff row" on public.staff
  for select to authenticated using (user_id = (select auth.uid()));

-- ---- reply lock ---------------------------------------------------------------------
-- Each customer message starts its own function run. This makes sure only one run at
-- a time writes a reply for a lead. Returns true if the caller now holds the lock.

create function public.claim_reply_lock(p_lead bigint, p_seconds integer) returns boolean
language sql set search_path = ''
as $$
  with claimed as (
    update public.leads
       set reply_lock_until = now() + make_interval(secs => p_seconds)
     where id = p_lead
       and (reply_lock_until is null or reply_lock_until < now())
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_reply_lock(bigint, integer) from public, anon, authenticated;
grant execute on function public.claim_reply_lock(bigint, integer) to service_role;

-- Let the dashboard update live when leads and messages change.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.leads, public.messages;
  end if;
end $$;

-- ---- table permissions --------------------------------------------------------------
-- Newer Supabase projects do not grant these automatically for tables made in SQL.

grant usage on schema public to service_role, authenticated;

grant select, insert, update, delete on public.leads, public.messages, public.bot_knowledge, public.staff to service_role;

grant select, update on public.leads to authenticated;
grant select on public.messages to authenticated;
grant select, insert, update on public.bot_knowledge to authenticated;
grant select on public.staff to authenticated;
