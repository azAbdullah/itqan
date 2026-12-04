-- Each memorized page knows whether it was an old strong page; its rabt period is read from
-- plan_state.strong_rabt when the wird is built, so a change of the setting reaches all of them.
ALTER TABLE memorized ADD COLUMN strong INTEGER NOT NULL DEFAULT 0 CHECK (strong IN (0, 1));
-- The kind chosen for each page of the day ('new', 'weak', 'strong'), for the log.
ALTER TABLE days ADD COLUMN hifz_kinds TEXT CHECK (hifz_kinds IS NULL OR json_valid(hifz_kinds));
-- Days in rabt for old strong pages. 30 is every other page's period, so nothing changes until it is lowered.
ALTER TABLE plan_state ADD COLUMN strong_rabt INTEGER NOT NULL DEFAULT 30 CHECK (strong_rabt IN (10, 15, 20, 30));
