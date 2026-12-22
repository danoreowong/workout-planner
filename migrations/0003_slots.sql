-- The Hevy routine this app fills, and which planned session is in it. One per person for now (position 1).
-- sent_hash and hevy_hash are fingerprints of what was sent and of what Hevy then held. No session text is stored.
CREATE TABLE slots (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  routine_id TEXT,
  event_id TEXT,
  event_date TEXT,
  sent_hash TEXT,
  hevy_hash TEXT,
  pending TEXT,
  busy_until INTEGER,
  updated_at INTEGER,
  PRIMARY KEY (user_id, position)
);
