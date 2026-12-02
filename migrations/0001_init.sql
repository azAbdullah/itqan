-- Every user-owned table carries user_id. There is no cascade: the account deletion
-- batch in worker/routes.ts lists every table explicitly.

CREATE TABLE invites (
  email TEXT PRIMARY KEY CHECK (email = lower(trim(email))),
  created_at INTEGER NOT NULL,
  created_by TEXT,
  revoked_at INTEGER
) STRICT;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  -- The invited address of the first login. NULL only for the configured admin.
  invite_email TEXT UNIQUE,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- Revoking an invite kills its sessions, whoever does the revoking.
CREATE TRIGGER invites_revoked AFTER UPDATE OF revoked_at ON invites
WHEN NEW.revoked_at IS NOT NULL
BEGIN
  DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE invite_email = NEW.email);
END;
CREATE TRIGGER invites_deleted AFTER DELETE ON invites
BEGIN
  DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE invite_email = OLD.email);
END;

-- One row per user; version guards every change to the days, plan and standing of a user.
CREATE TABLE plan_state (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 0,
  memorized_count INTEGER NOT NULL DEFAULT 0,
  pending_repeat TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pending_repeat)),
  cycle TEXT CHECK (cycle IS NULL OR json_valid(cycle)),
  city_changed_at INTEGER,
  -- The suspension (its first day) that the last pledge answers.
  pledge_for TEXT,
  -- When the cron job next has something to do; NULL before setup.
  next_due INTEGER
) STRICT;
CREATE INDEX plan_state_due ON plan_state(next_due) WHERE next_due IS NOT NULL;

-- A zero-row UPDATE does not roll back a D1 batch, so a stale version must raise.
-- Every batch that changes a user starts by inserting here. Nothing is stored.
CREATE VIEW version_guard AS SELECT user_id, version AS expected FROM plan_state;
CREATE TRIGGER version_guard_check INSTEAD OF INSERT ON version_guard
BEGIN
  SELECT RAISE(ABORT, 'stale_version') WHERE NOT EXISTS (
    SELECT 1 FROM plan_state WHERE user_id = NEW.user_id AND version = NEW.expected);
END;

CREATE TABLE configs (
  user_id TEXT NOT NULL REFERENCES users(id),
  effective_day TEXT NOT NULL,
  config TEXT NOT NULL CHECK (json_valid(config)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, effective_day)
) STRICT, WITHOUT ROWID;

CREATE TABLE days (
  user_id TEXT NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,
  -- NULL only on suspended days, which have no deadline.
  start_at INTEGER, fajr_at INTEGER, dhuhr_at INTEGER,
  is_repeat INTEGER NOT NULL,
  assignment TEXT NOT NULL CHECK (json_valid(assignment)),
  done_at TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(done_at)),
  excuse_at INTEGER,
  completed_at INTEGER,
  verdict TEXT CHECK (verdict IN ('done', 'caught_up', 'excused', 'missed', 'suspended')),
  closed_at INTEGER,
  PRIMARY KEY (user_id, day),
  CHECK (ifnull(verdict, '') = 'suspended'
    OR (start_at IS NOT NULL AND fajr_at IS NOT NULL AND dhuhr_at IS NOT NULL
      AND start_at < fajr_at AND fajr_at < dhuhr_at)),
  CHECK ((verdict IS NULL) = (closed_at IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE memorized (
  user_id TEXT NOT NULL REFERENCES users(id),
  unit INTEGER NOT NULL CHECK (unit BETWEEN 1 AND 1208),
  -- NULL: memorized before using the app.
  on_day TEXT,
  PRIMARY KEY (user_id, unit)
) STRICT, WITHOUT ROWID;

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('setup', 'config', 'done', 'excused', 'completed', 'missed',
    'suspension_started', 'pledged', 'suspended', 'reopened', 'miss_cancelled')),
  day TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
) STRICT;
CREATE INDEX events_user ON events(user_id, id);
CREATE INDEX events_standing ON events(user_id, day)
  WHERE kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled');
CREATE UNIQUE INDEX events_one_miss ON events(user_id, day) WHERE kind = 'missed';

CREATE TABLE idempotency (
  user_id TEXT NOT NULL REFERENCES users(id),
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
) STRICT, WITHOUT ROWID;
CREATE INDEX idempotency_age ON idempotency(created_at);

-- Used from later phases.
CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  source TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'undone')),
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, fingerprint)
) STRICT;
CREATE TABLE legacy (
  import_id TEXT NOT NULL REFERENCES imports(id),
  row_no INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  day TEXT,
  data TEXT NOT NULL CHECK (json_valid(data)),
  PRIMARY KEY (import_id, row_no)
) STRICT, WITHOUT ROWID;
CREATE INDEX legacy_user ON legacy(user_id);

CREATE TABLE admin_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  -- No foreign keys: the audit outlives a deleted account and holds only its random id.
  admin_id TEXT NOT NULL,
  target_id TEXT,
  action TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
) STRICT;

CREATE TABLE announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
) STRICT;

CREATE TABLE pledge_texts (
  version INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
-- Placeholder wording until the admin writes one.
INSERT INTO pledge_texts (version, text, created_at)
VALUES (1, 'أتعهد أن ألتزم بوردي اليومي في وقته وألا أفرط فيه.', 0);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
INSERT INTO settings (key, value) VALUES ('hijri_shift', '0');

-- The only documented path that may delete history: the account deletion batch inserts
-- the user here first and removes the row last, inside one transaction.
CREATE TABLE account_deletions (user_id TEXT PRIMARY KEY) STRICT;

CREATE TRIGGER events_no_update BEFORE UPDATE ON events
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events
WHEN NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = OLD.user_id)
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER admin_actions_no_update BEFORE UPDATE ON admin_actions
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER admin_actions_no_delete BEFORE DELETE ON admin_actions
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER pledge_texts_no_update BEFORE UPDATE ON pledge_texts
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER pledge_texts_no_delete BEFORE DELETE ON pledge_texts
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;

-- The list and bounds of a day never change, and a closed day never changes at all.
CREATE TRIGGER days_fixed BEFORE UPDATE ON days
WHEN OLD.verdict IS NOT NULL OR NEW.user_id IS NOT OLD.user_id OR NEW.day IS NOT OLD.day
  OR NEW.start_at IS NOT OLD.start_at OR NEW.fajr_at IS NOT OLD.fajr_at
  OR NEW.dhuhr_at IS NOT OLD.dhuhr_at OR NEW.is_repeat IS NOT OLD.is_repeat
  OR NEW.assignment IS NOT OLD.assignment
BEGIN
  SELECT RAISE(ABORT, 'day_fixed');
END;
CREATE TRIGGER days_no_delete BEFORE DELETE ON days
WHEN NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = OLD.user_id)
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;

-- INSERT OR REPLACE skips delete triggers, so a replacing insert is refused too.
CREATE TRIGGER days_no_replace BEFORE INSERT ON days
WHEN EXISTS (SELECT 1 FROM days WHERE user_id = NEW.user_id AND day = NEW.day)
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE constraint failed: days');
END;
CREATE TRIGGER events_no_replace BEFORE INSERT ON events
WHEN EXISTS (SELECT 1 FROM events WHERE id = NEW.id)
  OR (NEW.kind = 'missed' AND EXISTS (
    SELECT 1 FROM events WHERE user_id = NEW.user_id AND day = NEW.day AND kind = 'missed'))
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE constraint failed: events');
END;
