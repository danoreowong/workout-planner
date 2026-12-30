-- Sessions with an unusual number that the person has said is right, before auto-sync gets to them.
-- hash is a fingerprint of the exercises, so a later change is asked about again. No session text is stored.
CREATE TABLE checked (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  event_date TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (user_id, event_id)
);
