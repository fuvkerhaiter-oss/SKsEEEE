-- Optional YouTube preview video shown to customers on the skill page.
ALTER TABLE skills ADD COLUMN preview_video_url TEXT NOT NULL DEFAULT '';
