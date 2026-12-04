-- Customer ratings and reviews
CREATE TABLE reviews (
  id          TEXT PRIMARY KEY,
  skill_id    TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  order_id    TEXT UNIQUE,                     -- set for verified buyers (one review per purchase)
  name        TEXT NOT NULL,
  email       TEXT NOT NULL DEFAULT '',        -- never shown publicly
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | published | hidden
  reply       TEXT,
  replied_at  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_reviews_skill ON reviews(skill_id, status, created_at DESC);
CREATE INDEX idx_reviews_status ON reviews(status, created_at DESC);

-- Cached rating per skill (recomputed whenever a review changes)
ALTER TABLE skills ADD COLUMN rating_avg REAL NOT NULL DEFAULT 0;
ALTER TABLE skills ADD COLUMN rating_count INTEGER NOT NULL DEFAULT 0;

-- Refunds revoke access
ALTER TABLE orders ADD COLUMN status TEXT NOT NULL DEFAULT 'paid';  -- paid | refunded
ALTER TABLE orders ADD COLUMN payment_intent TEXT;
CREATE INDEX idx_orders_payment_intent ON orders(payment_intent);

-- Generic fixed-window rate limiting (reviews, recovery emails, checkout)
CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,
  count        INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
