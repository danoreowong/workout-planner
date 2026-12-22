-- Which Hevy exercise a name in the plan means, as confirmed by the person. "kind" is what the sets hold: weight, reps or time.
CREATE TABLE matches (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  template_id TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, name_key, kind)
);

-- Set while one request renews a Hevy token, because each refresh token works only once.
ALTER TABLE connections ADD COLUMN refreshing_until INTEGER;
