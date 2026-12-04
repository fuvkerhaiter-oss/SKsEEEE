-- Download protection: per-buyer licence IDs, email-verified downloads,
-- per-version download limits and a download log used to spot shared links.
-- Run once in Supabase: Dashboard → SQL Editor → paste → Run. Safe to run twice.

-- orders.status gains 'revoked' (access switched off by the owner after a leak).
alter table orders drop constraint if exists orders_status_check;

alter table orders add column if not exists license_code text;
alter table orders add column if not exists download_bonus integer not null default 0;
create unique index if not exists orders_license_code_key on orders (license_code);

-- One row per started download (the first byte of the file).
create table if not exists download_log (
  id          bigint generated always as identity primary key,
  order_id    text   not null references orders (id) on delete cascade,
  version_id  text   not null,
  ip          text,
  country     text,
  created_at  bigint not null
);
create index if not exists download_log_order_idx on download_log (order_id, created_at desc);
create index if not exists download_log_version_idx on download_log (order_id, version_id);

-- The one-time code emailed to a buyer before their first download on a browser.
create table if not exists download_codes (
  order_id    text    primary key references orders (id) on delete cascade,
  code_hash   text    not null,
  expires_at  bigint  not null,
  attempts    integer not null default 0
);

-- Only the Worker (service role key) may touch these tables.
alter table download_log enable row level security;
alter table download_codes enable row level security;
