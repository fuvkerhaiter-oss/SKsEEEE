-- Skillvault schema (Cloudflare D1 / SQLite)

CREATE TABLE skills (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,
  title              TEXT NOT NULL,
  tagline            TEXT NOT NULL DEFAULT '',
  description        TEXT NOT NULL DEFAULT '',
  category           TEXT NOT NULL DEFAULT 'General',
  tags               TEXT NOT NULL DEFAULT '[]',
  price_cents        INTEGER NOT NULL DEFAULT 0,
  accent             TEXT NOT NULL DEFAULT 'ember',
  glyph              TEXT NOT NULL DEFAULT '✦',
  cover_key          TEXT,
  status             TEXT NOT NULL DEFAULT 'draft',      -- draft | published | archived
  featured           INTEGER NOT NULL DEFAULT 0,
  current_version_id TEXT,
  download_count     INTEGER NOT NULL DEFAULT 0,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX idx_skills_listing ON skills(status, featured DESC, created_at DESC);

-- Every upload is an immutable version. Files live in R2, never in the database.
CREATE TABLE skill_versions (
  id          TEXT PRIMARY KEY,
  skill_id    TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  version     TEXT NOT NULL,
  changelog   TEXT NOT NULL DEFAULT '',
  file_key    TEXT NOT NULL,
  file_name   TEXT NOT NULL,
  size        INTEGER NOT NULL DEFAULT 0,
  file_count  INTEGER,
  upload_id   TEXT,                                      -- R2 multipart id while uploading
  status      TEXT NOT NULL DEFAULT 'uploading',         -- uploading | ready
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_versions_skill ON skill_versions(skill_id, created_at DESC);

CREATE TABLE orders (
  id                TEXT PRIMARY KEY,
  skill_id          TEXT NOT NULL REFERENCES skills(id),
  email             TEXT NOT NULL DEFAULT '',
  amount_cents      INTEGER NOT NULL,
  currency          TEXT NOT NULL,
  stripe_session_id TEXT UNIQUE,
  access_token      TEXT NOT NULL UNIQUE,
  download_count    INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL
);
CREATE INDEX idx_orders_email ON orders(email);
CREATE INDEX idx_orders_created ON orders(created_at DESC);

CREATE TABLE downloads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id   TEXT NOT NULL,
  order_id   TEXT,
  country    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_downloads_created ON downloads(created_at);

CREATE TABLE login_attempts (
  ip           TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);
