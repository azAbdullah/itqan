-- Configurable rabt duration (0 = enter review on the cycle after next, or 10..40 days),
-- and whether old strong pages have their own rabt duration or share the main one.
ALTER TABLE plan_state ADD COLUMN old_strong_rabt INTEGER;
UPDATE plan_state SET old_strong_rabt = strong_rabt;
ALTER TABLE plan_state DROP COLUMN strong_rabt;
ALTER TABLE plan_state ADD COLUMN strong_rabt INTEGER NOT NULL DEFAULT 30
  CHECK (strong_rabt IN (0, 10, 15, 20, 25, 30, 35, 40));
UPDATE plan_state SET strong_rabt = old_strong_rabt;
ALTER TABLE plan_state DROP COLUMN old_strong_rabt;

ALTER TABLE plan_state ADD COLUMN rabt_days INTEGER NOT NULL DEFAULT 30
  CHECK (rabt_days IN (0, 10, 15, 20, 25, 30, 35, 40));
ALTER TABLE plan_state ADD COLUMN split_rabt INTEGER NOT NULL DEFAULT 0
  CHECK (split_rabt IN (0, 1));
UPDATE plan_state SET split_rabt = 1 WHERE strong_rabt != 30;
