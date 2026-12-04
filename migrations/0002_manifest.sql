-- File listing of each version ([[path, size], ...] JSON), shown as "What's inside" on the skill page.
ALTER TABLE skill_versions ADD COLUMN manifest TEXT;
