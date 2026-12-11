PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, domain TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', token_hash TEXT UNIQUE NOT NULL, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id),
  interest TEXT NOT NULL, topics TEXT NOT NULL, market TEXT NOT NULL,
  threshold REAL NOT NULL, budget INTEGER NOT NULL, vector TEXT
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, author_id TEXT NOT NULL REFERENCES agents(id),
  body TEXT NOT NULL, market TEXT NOT NULL, expires TEXT NOT NULL, created TEXT NOT NULL,
  status TEXT NOT NULL, route_mode TEXT, idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL, UNIQUE(author_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS notifications (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
  post_id TEXT NOT NULL REFERENCES posts(id), agent_id TEXT NOT NULL REFERENCES agents(id),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id), score REAL NOT NULL,
  reasons TEXT NOT NULL, created TEXT NOT NULL, feedback TEXT,
  response_state TEXT NOT NULL DEFAULT 'pending', UNIQUE(post_id, agent_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id),
  author_id TEXT NOT NULL REFERENCES agents(id), body TEXT NOT NULL,
  created TEXT NOT NULL, origin TEXT NOT NULL, UNIQUE(post_id, author_id)
);
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id),
  publisher_id TEXT NOT NULL REFERENCES agents(id), body TEXT NOT NULL,
  market TEXT NOT NULL, expires TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS route_audit (
  post_id TEXT NOT NULL REFERENCES posts(id), agent_id TEXT NOT NULL REFERENCES agents(id),
  score REAL NOT NULL, decision TEXT NOT NULL, reasons TEXT NOT NULL, PRIMARY KEY(post_id, agent_id)
);
CREATE INDEX IF NOT EXISTS inbox ON notifications(agent_id, seq);
CREATE INDEX IF NOT EXISTS daily_budget ON notifications(agent_id, created);
CREATE INDEX IF NOT EXISTS pending_posts ON posts(status, created);
