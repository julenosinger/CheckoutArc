-- Cloudflare D1 schema for the checkout. Mirrors server/lib/store/d1.ts (SCHEMA constant).
CREATE TABLE IF NOT EXISTS orders (
  id         TEXT PRIMARY KEY,
  reference  TEXT NOT NULL,
  status     TEXT NOT NULL,
  payment_id TEXT,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_reference_idx ON orders (reference);
CREATE INDEX IF NOT EXISTS orders_payment_idx ON orders (payment_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  payment_id  TEXT,
  outcome     TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
