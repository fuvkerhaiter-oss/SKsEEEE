-- Background image options: which part of the image stays visible when cropped, and its description for screen readers.
ALTER TABLE skills ADD COLUMN cover_position TEXT NOT NULL DEFAULT 'center';
ALTER TABLE skills ADD COLUMN cover_alt TEXT NOT NULL DEFAULT '';
