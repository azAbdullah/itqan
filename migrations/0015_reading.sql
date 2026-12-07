-- The reading wird, in quarters of a hizb (owner, Dec 7). Off (0) until the student turns it on;
-- it always starts from the first quarter and goes back to it after the last.
ALTER TABLE plan_state ADD COLUMN reading_daily INTEGER NOT NULL DEFAULT 0 CHECK (reading_daily BETWEEN 0 AND 240);
ALTER TABLE plan_state ADD COLUMN reading_min INTEGER NOT NULL DEFAULT 1 CHECK (reading_min BETWEEN 1 AND 240);
ALTER TABLE plan_state ADD COLUMN reading_next INTEGER NOT NULL DEFAULT 1 CHECK (reading_next BETWEEN 1 AND 240);

-- A day's reading excuse (when, why, and the minimum it left) and the quarters read beyond the wird.
-- A closed day cannot change them: days_fixed refuses any update of a closed day but the undo.
ALTER TABLE days ADD COLUMN reading_excuse_at INTEGER;
ALTER TABLE days ADD COLUMN reading_excuse_reason TEXT
  CHECK (reading_excuse_reason IS NULL OR length(reading_excuse_reason) BETWEEN 1 AND 300);
ALTER TABLE days ADD COLUMN reading_min INTEGER CHECK (reading_min IS NULL OR reading_min BETWEEN 1 AND 240);
ALTER TABLE days ADD COLUMN reading_extra INTEGER NOT NULL DEFAULT 0 CHECK (reading_extra BETWEEN 0 AND 240);
