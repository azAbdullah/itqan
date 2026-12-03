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

CREATE TRIGGER excuses_no_replace BEFORE INSERT ON excuses
WHEN EXISTS (SELECT 1 FROM excuses WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE constraint failed: excuses');
END;

-- How many repetitions the new page was given: 40 is new, 30 is an old weak page. Older days have none.
ALTER TABLE days ADD COLUMN hifz_target INTEGER CHECK (hifz_target IS NULL OR hifz_target IN (30, 40));

-- What completing the last day changed in the plan, so that a completion pressed by mistake can be undone.
ALTER TABLE plan_state ADD COLUMN undo TEXT CHECK (undo IS NULL OR json_valid(undo));

-- As before, with one opening: the last day of a user, completed before its end, may be open again.
DROP TRIGGER days_fixed;
CREATE TRIGGER days_fixed BEFORE UPDATE ON days
WHEN (OLD.verdict IS NOT NULL AND NOT (OLD.verdict IN ('done', 'excused') AND NEW.verdict IS NULL
    AND NEW.closed_at IS NULL AND NEW.completed_at IS NULL AND NEW.excuse_at IS OLD.excuse_at
    AND NEW.excuse_reason IS OLD.excuse_reason
    AND NOT EXISTS (SELECT 1 FROM days WHERE user_id = OLD.user_id AND day > OLD.day)))
  OR NEW.user_id IS NOT OLD.user_id OR NEW.day IS NOT OLD.day
  OR NEW.start_at IS NOT OLD.start_at OR NEW.fajr_at IS NOT OLD.fajr_at
  OR NEW.dhuhr_at IS NOT OLD.dhuhr_at OR NEW.is_repeat IS NOT OLD.is_repeat
  OR NEW.assignment IS NOT OLD.assignment
BEGIN
  SELECT RAISE(ABORT, 'day_fixed');
END;
