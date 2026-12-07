-- The reading wird in pages instead of quarters (owner, Dec 7): the bounds go from 240 to 604.
-- SQLite cannot change a CHECK, so the columns are made again. An account that had it on keeps
-- its numbers as pages and starts again from the first page; the open day takes its pages in the app.
ALTER TABLE plan_state ADD COLUMN old_daily INTEGER;
ALTER TABLE plan_state ADD COLUMN old_min INTEGER;
UPDATE plan_state SET old_daily = reading_daily, old_min = reading_min;
ALTER TABLE plan_state DROP COLUMN reading_daily;
ALTER TABLE plan_state DROP COLUMN reading_min;
ALTER TABLE plan_state DROP COLUMN reading_next;
ALTER TABLE plan_state ADD COLUMN reading_daily INTEGER NOT NULL DEFAULT 0 CHECK (reading_daily BETWEEN 0 AND 604);
ALTER TABLE plan_state ADD COLUMN reading_min INTEGER NOT NULL DEFAULT 1 CHECK (reading_min BETWEEN 1 AND 604);
ALTER TABLE plan_state ADD COLUMN reading_next INTEGER NOT NULL DEFAULT 1 CHECK (reading_next BETWEEN 1 AND 604);
UPDATE plan_state SET reading_daily = old_daily, reading_min = old_min;
ALTER TABLE plan_state DROP COLUMN old_daily;
ALTER TABLE plan_state DROP COLUMN old_min;

-- A day's minimum and extra, now in pages. No day of the first version used them on the live site, and a
-- closed day cannot be updated (days_fixed), so they are made again empty.
ALTER TABLE days DROP COLUMN reading_min;
ALTER TABLE days DROP COLUMN reading_extra;
ALTER TABLE days ADD COLUMN reading_min INTEGER CHECK (reading_min IS NULL OR reading_min BETWEEN 1 AND 604);
ALTER TABLE days ADD COLUMN reading_extra INTEGER NOT NULL DEFAULT 0 CHECK (reading_extra BETWEEN 0 AND 604);

-- As in 0009, with one opening (owner, Dec 7): until the next day opens, the last day may raise the pages
-- read beyond its reading, and nothing else, even once it is completed.
DROP TRIGGER days_fixed;
CREATE TRIGGER days_fixed BEFORE UPDATE ON days
WHEN (OLD.verdict IS NOT NULL
    AND NOT (OLD.verdict IN ('done', 'excused') AND NEW.verdict IS NULL
      AND NEW.closed_at IS NULL AND NEW.completed_at IS NULL AND NEW.excuse_at IS OLD.excuse_at
      AND NEW.excuse_reason IS OLD.excuse_reason
      AND NOT EXISTS (SELECT 1 FROM days WHERE user_id = OLD.user_id AND day > OLD.day))
    AND NOT (NEW.reading_extra > OLD.reading_extra AND json_extract(OLD.done_at, '$.reading') IS NOT NULL
      AND NEW.verdict IS OLD.verdict AND NEW.closed_at IS OLD.closed_at AND NEW.completed_at IS OLD.completed_at
      AND NEW.done_at IS OLD.done_at AND NEW.excuse_at IS OLD.excuse_at AND NEW.excuse_reason IS OLD.excuse_reason
      AND NEW.reported_at IS OLD.reported_at AND NEW.hifz_target IS OLD.hifz_target AND NEW.hifz_kinds IS OLD.hifz_kinds
      AND NEW.reading_excuse_at IS OLD.reading_excuse_at AND NEW.reading_excuse_reason IS OLD.reading_excuse_reason
      AND NEW.reading_min IS OLD.reading_min
      AND NOT EXISTS (SELECT 1 FROM days WHERE user_id = OLD.user_id AND day > OLD.day)))
  OR NEW.user_id IS NOT OLD.user_id OR NEW.day IS NOT OLD.day
  OR NEW.start_at IS NOT OLD.start_at OR NEW.fajr_at IS NOT OLD.fajr_at
  OR NEW.dhuhr_at IS NOT OLD.dhuhr_at OR NEW.is_repeat IS NOT OLD.is_repeat
  OR (NEW.assignment IS NOT OLD.assignment AND NOT (OLD.verdict IS NULL AND NEW.verdict IS NULL
    AND json_valid(NEW.assignment)
    AND json_extract(NEW.assignment, '$.repeat') IS json_extract(OLD.assignment, '$.repeat')
    AND json_extract(NEW.assignment, '$.rabt') IS json_extract(OLD.assignment, '$.rabt')
    AND json_extract(NEW.assignment, '$.review') IS json_extract(OLD.assignment, '$.review')))
BEGIN
  SELECT RAISE(ABORT, 'day_fixed');
END;
