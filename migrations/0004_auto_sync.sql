-- One row per person who has turned auto-sync on or off. due_at is set when something may have changed, and cleared once handled.
CREATE TABLE sync (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  auto INTEGER NOT NULL,
  time_zone TEXT NOT NULL,
  due_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  busy_until INTEGER,
  synced_at INTEGER,
  synced_day TEXT,
  held TEXT
);
CREATE INDEX sync_due ON sync (due_at);

-- Planned sessions already logged in Hevy, so they aren't offered again. Only IDs and dates.
CREATE TABLE done (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  event_date TEXT NOT NULL,
  PRIMARY KEY (user_id, event_id)
);

-- When the current session was first put in the routine: a workout started before then was a different session.
ALTER TABLE slots ADD COLUMN filled_at INTEGER;
-- 1 when the person sent this session themselves, so auto-sync keeps it until it's done.
ALTER TABLE slots ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 0;
UPDATE slots SET filled_at = updated_at;
