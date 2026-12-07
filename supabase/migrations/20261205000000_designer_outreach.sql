-- Interior designer messaging: who the designers are, what there is to tell them,
-- and a record of every message. Run once, after the first setup file.

create table public.designers (
  id                bigint generated always as identity primary key,
  phone             text not null unique,          -- digits with country code, e.g. 919876543210
  name              text not null default '',
  firm              text not null default '',
  city              text not null default '',
  notes             text not null default '',
  opted_out         boolean not null default false,
  -- the catalogue this designer last received
  catalogue_sent_id bigint,
  last_message_at   timestamptz,
  last_ack_at       timestamptz,
  created_at        timestamptz not null default now()
);

-- A new row here is announced to designers automatically.
create table public.products (
  id          bigint generated always as identity primary key,
  name        text not null,
  description text not null default '',
  image_url   text not null default '',            -- public link to a photo (JPG or PNG)
  announce    boolean not null default true,       -- set false to add a product quietly
  created_at  timestamptz not null default now()
);

-- The newest row is the current catalogue. Add a row when the catalogue changes.
create table public.catalogues (
  id         bigint generated always as identity primary key,
  title      text not null default 'Studio Notch Catalogue',
  file_url   text not null,                        -- public link to the PDF
  created_at timestamptz not null default now()
);

-- Greetings go out on the morning of on_date (India time).
create table public.festivals (
  id         bigint generated always as identity primary key,
  name       text not null,                        -- as it should read in the message, e.g. Diwali
  on_date    date not null,
  created_at timestamptz not null default now(),
  unique (name, on_date)
);

create table public.designer_messages (
  id          bigint generated always as identity primary key,
  designer_id bigint not null references public.designers (id) on delete cascade,
  direction   text not null check (direction in ('in', 'out')),
  kind        text not null,                       -- product, catalogue, festival, ack, reply
  ref_id      bigint,                              -- the product, catalogue or festival it was about
  body        text not null default '',
  status      text not null default 'sent',        -- sending, sent
  wa_id       text unique,
  created_at  timestamptz not null default now()
);

create index designer_messages_designer on public.designer_messages (designer_id, id);

-- One designer never gets the same product, catalogue or festival greeting twice,
-- even if two runs overlap.
create unique index designer_messages_once
  on public.designer_messages (designer_id, kind, ref_id)
  where direction = 'out' and ref_id is not null;

-- ---- access rules -------------------------------------------------------------------

alter table public.designers enable row level security;
alter table public.products enable row level security;
alter table public.catalogues enable row level security;
alter table public.festivals enable row level security;
alter table public.designer_messages enable row level security;

create policy "staff read designers" on public.designers for select to authenticated using (public.is_staff());
create policy "staff add designers" on public.designers for insert to authenticated with check (public.is_staff());
create policy "staff edit designers" on public.designers for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy "staff read products" on public.products for select to authenticated using (public.is_staff());
create policy "staff add products" on public.products for insert to authenticated with check (public.is_staff());
create policy "staff edit products" on public.products for update to authenticated using (public.is_staff()) with check (public.is_staff());

create policy "staff read catalogues" on public.catalogues for select to authenticated using (public.is_staff());
create policy "staff add catalogues" on public.catalogues for insert to authenticated with check (public.is_staff());

create policy "staff read festivals" on public.festivals for select to authenticated using (public.is_staff());
create policy "staff add festivals" on public.festivals for insert to authenticated with check (public.is_staff());
create policy "staff edit festivals" on public.festivals for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "staff remove festivals" on public.festivals for delete to authenticated using (public.is_staff());

create policy "staff read designer messages" on public.designer_messages for select to authenticated using (public.is_staff());

-- ---- table permissions --------------------------------------------------------------

grant select, insert, update, delete
  on public.designers, public.products, public.catalogues, public.festivals, public.designer_messages
  to service_role;

grant select, insert, update on public.designers, public.products to authenticated;
grant select, insert on public.catalogues to authenticated;
grant select, insert, update, delete on public.festivals to authenticated;
grant select on public.designer_messages to authenticated;

-- ---- a public folder for product photos and the catalogue PDF -----------------------
-- WhatsApp fetches these files by link, so the folder has to be readable by anyone
-- who has the link. Upload through Supabase > Storage > showroom-media.

insert into storage.buckets (id, name, public)
values ('showroom-media', 'showroom-media', true)
on conflict (id) do nothing;
