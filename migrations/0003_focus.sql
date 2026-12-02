-- The chosen surah or juz: committed to until every page it touches is memorized.
ALTER TABLE plan_state ADD COLUMN focus TEXT CHECK (focus IS NULL OR json_valid(focus));
ALTER TABLE plan_state ADD COLUMN focus_started INTEGER NOT NULL DEFAULT 0;
-- Units of the focus not memorized yet.
ALTER TABLE plan_state ADD COLUMN focus_left INTEGER NOT NULL DEFAULT 0;
-- {"focus": ...} waiting for the next fresh day; NULL when nothing was asked for.
ALTER TABLE plan_state ADD COLUMN next_focus TEXT CHECK (next_focus IS NULL OR json_valid(next_focus));
-- The page of which only one half is memorized; it comes before anything else.
ALTER TABLE plan_state ADD COLUMN half_page INTEGER;

UPDATE plan_state SET half_page = (
  SELECT min(page) FROM (SELECT (unit + 1) / 2 AS page FROM memorized
    WHERE user_id = plan_state.user_id GROUP BY (unit + 1) / 2 HAVING count(*) = 1));

-- New event kinds need a new CHECK, so the table is rebuilt with the same rows.
DROP TRIGGER events_no_update;
DROP TRIGGER events_no_delete;
DROP TRIGGER events_no_replace;
CREATE TABLE events_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('setup', 'config', 'done', 'excused', 'completed', 'missed',
    'suspension_started', 'pledged', 'suspended', 'reopened', 'miss_cancelled',
    'focus_asked', 'focus_started', 'focus_dropped', 'focus_finished')),
  day TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
) STRICT;
INSERT INTO events_new (id, user_id, at, kind, day, data) SELECT id, user_id, at, kind, day, data FROM events;
DROP TABLE events;
ALTER TABLE events_new RENAME TO events;
CREATE INDEX events_user ON events(user_id, id);
CREATE INDEX events_standing ON events(user_id, day)
  WHERE kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled');
CREATE UNIQUE INDEX events_one_miss ON events(user_id, day) WHERE kind = 'missed';
CREATE TRIGGER events_no_update BEFORE UPDATE ON events
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER events_no_replace BEFORE INSERT ON events
WHEN EXISTS (SELECT 1 FROM events WHERE id = NEW.id)
  OR (NEW.kind = 'missed' AND EXISTS (
    SELECT 1 FROM events WHERE user_id = NEW.user_id AND day = NEW.day AND kind = 'missed'))
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE constraint failed: events');
END;
