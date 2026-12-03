-- An excuse from hifz over a range of days. Nothing else is lifted by it.
CREATE TABLE excuses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  from_day TEXT NOT NULL,
  to_day TEXT NOT NULL,
  -- The last day it really covers: earlier than to_day when ended early.
  last_day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('illness', 'travel', 'exams', 'other')),
  details TEXT NOT NULL CHECK (length(details) BETWEEN 1 AND 280),
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  CHECK (from_day <= to_day AND last_day <= to_day)
) STRICT;
CREATE INDEX excuses_user ON excuses(user_id, last_day);

-- It can only be ended early, once.
CREATE TRIGGER excuses_fixed BEFORE UPDATE ON excuses
WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.last_day > OLD.last_day OR NEW.id IS NOT OLD.id
  OR NEW.user_id IS NOT OLD.user_id OR NEW.from_day IS NOT OLD.from_day OR NEW.to_day IS NOT OLD.to_day
  OR NEW.kind IS NOT OLD.kind OR NEW.details IS NOT OLD.details OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'excuse_fixed');
END;
CREATE TRIGGER excuses_no_delete BEFORE DELETE ON excuses
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;

-- How many repetitions the new page was given: 40 is new, 30 is an old weak page. Older days have none.
ALTER TABLE days ADD COLUMN hifz_target INTEGER CHECK (hifz_target IS NULL OR hifz_target IN (30, 40));
