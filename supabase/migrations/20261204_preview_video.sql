-- Preview video: optional YouTube video URL shown to customers on the skill page.
-- Run once in Supabase: Dashboard → SQL Editor → paste → Run. Safe to run twice.

alter table public.skills
  add column if not exists preview_video_url text not null default '';
