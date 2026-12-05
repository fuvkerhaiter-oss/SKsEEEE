-- Visitor analytics for the studio's Visitors page.
-- Run once in Supabase: Dashboard → SQL Editor → paste → Run. Safe to run twice.
--
-- Privacy by design: no cookies, no IP addresses stored. A visitor is a hash of
-- (secret + IP + browser + month), so the same person is recognised within a month
-- but can't be traced back to an IP. Location is city-level, from Cloudflare.

create table if not exists analytics_sessions (
  id           text   primary key,
  visitor_id   text   not null,
  started_at   bigint not null,
  last_seen    bigint not null,
  entry_path   text   not null default '/',
  exit_path    text   not null default '/',
  referrer     text   not null default '',      -- referring site (host only)
  source       text   not null default 'Direct', -- utm_source, else referrer, else Direct
  utm_medium   text   not null default '',
  utm_campaign text   not null default '',
  country      text   not null default '',      -- ISO code
  region       text   not null default '',
  city         text   not null default '',
  network      text   not null default '',      -- ISP / organisation
  device       text   not null default 'desktop',  -- desktop | mobile | tablet
  browser      text   not null default '',
  os           text   not null default '',
  language     text   not null default '',
  screen       text   not null default '',
  pageviews    integer not null default 0,
  engaged_ms   bigint  not null default 0,      -- time the tab was visible
  downloads    integer not null default 0,
  order_id     text,
  email        text   not null default ''       -- set when this visit bought something
);
create index if not exists analytics_sessions_started_idx on analytics_sessions (started_at desc);
create index if not exists analytics_sessions_visitor_idx on analytics_sessions (visitor_id, last_seen desc);

create table if not exists analytics_pageviews (
  id          bigint generated always as identity primary key,
  session_id  text   not null references analytics_sessions (id) on delete cascade,
  path        text   not null,
  title       text   not null default '',
  engaged_ms  integer not null default 0,
  created_at  bigint not null
);
create index if not exists analytics_pageviews_session_idx on analytics_pageviews (session_id, created_at);
create index if not exists analytics_pageviews_created_idx on analytics_pageviews (created_at desc);

create table if not exists analytics_events (
  id          bigint generated always as identity primary key,
  session_id  text   not null references analytics_sessions (id) on delete cascade,
  type        text   not null,                  -- download | free_download | checkout | purchase | search | review
  label       text   not null default '',       -- skill title, search words …
  ref         text   not null default '',       -- skill slug / order id
  value       integer not null default 0,       -- cents for purchases
  created_at  bigint not null
);
create index if not exists analytics_events_session_idx on analytics_events (session_id, created_at);
create index if not exists analytics_events_type_idx on analytics_events (type, created_at desc);
create unique index if not exists analytics_events_purchase_once on analytics_events (ref) where type = 'purchase';

-- Only the Worker (service role key) may touch these tables.
alter table analytics_sessions enable row level security;
alter table analytics_pageviews enable row level security;
alter table analytics_events enable row level security;

-- Finds the visitor's open visit (active in the last 30 minutes) or starts a new one.
create or replace function analytics_session_for(p_visitor text, p_now bigint, p_path text, p_ctx jsonb)
returns text language plpgsql as $$
declare sid text;
begin
  select id into sid from analytics_sessions
   where visitor_id = p_visitor and last_seen > p_now - 1800000
   order by last_seen desc limit 1;
  if sid is null then
    sid := replace(gen_random_uuid()::text, '-', '');
    insert into analytics_sessions (id, visitor_id, started_at, last_seen, entry_path, exit_path, referrer, source,
      utm_medium, utm_campaign, country, region, city, network, device, browser, os, language, screen)
    values (sid, p_visitor, p_now, p_now, p_path, p_path,
      coalesce(p_ctx->>'referrer', ''), coalesce(nullif(p_ctx->>'source', ''), 'Direct'),
      coalesce(p_ctx->>'utm_medium', ''), coalesce(p_ctx->>'utm_campaign', ''),
      coalesce(p_ctx->>'country', ''), coalesce(p_ctx->>'region', ''), coalesce(p_ctx->>'city', ''),
      coalesce(p_ctx->>'network', ''), coalesce(nullif(p_ctx->>'device', ''), 'desktop'),
      coalesce(p_ctx->>'browser', ''), coalesce(p_ctx->>'os', ''), coalesce(p_ctx->>'language', ''),
      coalesce(p_ctx->>'screen', ''));
  else
    update analytics_sessions set last_seen = p_now,
      screen = case when screen = '' then coalesce(p_ctx->>'screen', '') else screen end
     where id = sid;
  end if;
  return sid;
end $$;

create or replace function track_pageview(p_visitor text, p_now bigint, p_path text, p_title text, p_ctx jsonb)
returns bigint language plpgsql as $$
declare sid text; pv bigint;
begin
  sid := analytics_session_for(p_visitor, p_now, p_path, p_ctx);
  update analytics_sessions set pageviews = pageviews + 1, exit_path = p_path where id = sid;
  insert into analytics_pageviews (session_id, path, title, created_at)
  values (sid, left(p_path, 300), left(coalesce(p_title, ''), 200), p_now) returning id into pv;
  return pv;
end $$;

-- Records how long a page was visible (only ever grows, capped at 30 minutes).
create or replace function track_engagement(p_pageview bigint, p_ms integer, p_now bigint)
returns void language plpgsql as $$
declare old_ms integer; sid text; new_ms integer;
begin
  new_ms := least(greatest(p_ms, 0), 1800000);
  select engaged_ms, session_id into old_ms, sid from analytics_pageviews where id = p_pageview;
  if sid is null or new_ms <= old_ms then return; end if;
  update analytics_pageviews set engaged_ms = new_ms where id = p_pageview;
  update analytics_sessions set engaged_ms = engaged_ms + (new_ms - old_ms), last_seen = greatest(last_seen, p_now) where id = sid;
end $$;

create or replace function track_event(p_visitor text, p_now bigint, p_type text, p_label text, p_ref text,
  p_value integer, p_email text, p_ctx jsonb)
returns void language plpgsql as $$
declare sid text;
begin
  sid := analytics_session_for(p_visitor, p_now, coalesce(p_ctx->>'path', '/'), p_ctx);
  insert into analytics_events (session_id, type, label, ref, value, created_at)
  values (sid, p_type, left(coalesce(p_label, ''), 200), left(coalesce(p_ref, ''), 200), coalesce(p_value, 0), p_now)
  on conflict do nothing;
  if p_type in ('download', 'free_download') then
    update analytics_sessions set downloads = downloads + 1 where id = sid;
  elsif p_type = 'purchase' then
    update analytics_sessions set order_id = p_ref, email = coalesce(nullif(p_email, ''), email) where id = sid;
  end if;
end $$;

-- Everything the Visitors page shows, in one round trip.
create or replace function analytics_report(p_from bigint, p_to bigint, p_tz_offset_ms bigint default 0)
returns jsonb language sql stable as $$
  with s as (select * from analytics_sessions where started_at >= p_from and started_at < p_to),
  pv as (select p.* from analytics_pageviews p where p.created_at >= p_from and p.created_at < p_to),
  ev as (select e.* from analytics_events e where e.created_at >= p_from and e.created_at < p_to)
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'visitors', count(distinct visitor_id),
        'sessions', count(*),
        'pageviews', coalesce(sum(pageviews), 0),
        'avg_ms', coalesce(round(avg(engaged_ms)), 0),
        'bounces', count(*) filter (where pageviews <= 1 and downloads = 0),
        'downloads', coalesce(sum(downloads), 0),
        'buyers', count(*) filter (where order_id is not null)) from s),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'visitors', v, 'sessions', n, 'pageviews', p) order by day), '[]'::jsonb) from (
        select to_char(to_timestamp((started_at + p_tz_offset_ms) / 1000.0) at time zone 'UTC', 'YYYY-MM-DD') as day,
          count(distinct visitor_id) as v, count(*) as n, coalesce(sum(pageviews), 0) as p
        from s group by 1) x),
    'pages', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select path as name, count(*) as n, round(avg(engaged_ms)) as avg_ms from pv group by path order by n desc limit 15) x),
    'sources', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select source as name, count(*) as n from s group by source order by n desc limit 15) x),
    'campaigns', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select utm_campaign as name, count(*) as n from s where utm_campaign <> '' group by utm_campaign order by n desc limit 10) x),
    'countries', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select country as name, count(*) as n from s group by country order by n desc limit 20) x),
    'cities', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select city || case when country <> '' then ', ' || country else '' end as name, count(*) as n
        from s where city <> '' group by city, country order by n desc limit 15) x),
    'devices', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select device as name, count(*) as n from s group by device order by n desc) x),
    'browsers', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select coalesce(nullif(browser, ''), 'Other') as name, count(*) as n from s group by 1 order by n desc limit 10) x),
    'systems', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select coalesce(nullif(os, ''), 'Other') as name, count(*) as n from s group by 1 order by n desc limit 10) x),
    'downloads', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select label as name, count(*) as n from ev where type in ('download', 'free_download') group by label order by n desc limit 15) x),
    'searches', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select lower(label) as name, count(*) as n from ev where type = 'search' group by 1 order by n desc limit 15) x),
    'funnel', (select jsonb_build_object(
        'checkouts', count(*) filter (where type = 'checkout'),
        'purchases', count(*) filter (where type = 'purchase'),
        'revenue', coalesce(sum(value) filter (where type = 'purchase'), 0)) from ev)
  );
$$;

-- Deletes analytics older than the cutoff (called daily by the Worker's cron).
create or replace function analytics_purge(p_before bigint)
returns void language sql as $$
  delete from analytics_sessions where last_seen < p_before;
$$;
