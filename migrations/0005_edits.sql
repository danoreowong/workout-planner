-- The person's own version of a planned session, for Hevy only. Used while the calendar still says what it said when they changed it.
CREATE TABLE edits (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  event_date TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (user_id, event_id)
);
