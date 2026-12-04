-- A change of the daily amount reaches the open day: only its hifz list may change, and only
-- while the day is open. Everything else stays exactly as in 0006.
DROP TRIGGER days_fixed;
CREATE TRIGGER days_fixed BEFORE UPDATE ON days
WHEN (OLD.verdict IS NOT NULL AND NOT (OLD.verdict IN ('done', 'excused') AND NEW.verdict IS NULL
    AND NEW.closed_at IS NULL AND NEW.completed_at IS NULL AND NEW.excuse_at IS OLD.excuse_at
    AND NEW.excuse_reason IS OLD.excuse_reason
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
