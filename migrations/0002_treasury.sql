CREATE TABLE IF NOT EXISTS treasury_preferences (
  scope TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  account_id TEXT
);
