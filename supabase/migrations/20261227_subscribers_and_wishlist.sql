-- Subscribe-first entry, subscriber prices, coming-soon skills and the email wishlist.
-- Entry: visitors subscribe on YouTube, send a screenshot, and the owner approves them
-- in the studio before they can download or buy.
-- Run this BEFORE deploying the version of the site that uses it.

create table if not exists subscriber_requests (
  id               text   primary key,
  email            text   not null,
  channel_name     text   not null,                    -- the person's own YouTube name
  status           text   not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected')),
  note             text   not null default '',         -- reason shown to the person when declined
  screenshot_key   text,                               -- R2 key; cleared 30 days after the decision
  screenshot_hash  text,                               -- spots the same picture sent twice
  open_token       text   unique,                      -- one-use link that opens access on another browser
  country          text,
  created_at       bigint not null,
  updated_at       bigint not null,
  decided_at       bigint
);
create index if not exists subscriber_requests_status_idx on subscriber_requests (status, created_at desc);
create index if not exists subscriber_requests_email_idx on subscriber_requests (email);
create index if not exists subscriber_requests_hash_idx on subscriber_requests (screenshot_hash);

-- What approved subscribers pay. Empty = the skill's normal price.
alter table skills add column if not exists subscriber_price_cents integer
  check (subscriber_price_cents is null or subscriber_price_cents >= 50);

-- Only the Worker (service role key) may touch this table.
alter table subscriber_requests enable row level security;

-- ── Coming soon + wishlist ──────────────────────────────────────────────────

-- skills.status gains 'coming_soon': shown in the store, can't be downloaded or bought yet.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'skills'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mstatus\M'
  loop
    execute format('alter table skills drop constraint %I', c.conname);
  end loop;
end $$;
alter table skills add constraint skills_status_check
  check (status in ('draft', 'coming_soon', 'published', 'archived'));

-- People who asked for one email when a coming-soon skill goes live.
create table if not exists wishlist (
  id           text   primary key,
  skill_id     text   not null references skills (id) on delete cascade,
  email        text   not null,
  token        text   not null unique,   -- "take me off the list" link
  created_at   bigint not null,
  notified_at  bigint,                   -- set when the launch email went out
  unique (skill_id, email)
);
create index if not exists wishlist_waiting_idx on wishlist (skill_id) where notified_at is null;
alter table wishlist enable row level security;
