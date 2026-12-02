-- Accounts are never deleted, so history has no deletion path any more.
DROP TRIGGER events_no_delete;
DROP TRIGGER days_no_delete;
DROP TABLE account_deletions;

CREATE TRIGGER events_no_delete BEFORE DELETE ON events
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER days_no_delete BEFORE DELETE ON days
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER users_no_delete BEFORE DELETE ON users
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;

-- An invite in use is revoked, never deleted.
CREATE TRIGGER invites_no_delete BEFORE DELETE ON invites
WHEN EXISTS (SELECT 1 FROM users WHERE invite_email = OLD.email)
BEGIN
  SELECT RAISE(ABORT, 'invite_in_use');
END;

-- The time between revoking an invite and restoring it counts as suspended, not missed.
ALTER TABLE invites ADD COLUMN restored_at INTEGER;

CREATE TABLE pauses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
) STRICT;
CREATE INDEX pauses_user ON pauses(user_id);

CREATE TRIGGER invites_paused AFTER UPDATE OF revoked_at ON invites
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  INSERT INTO pauses (user_id, started_at) SELECT id, NEW.revoked_at FROM users WHERE invite_email = NEW.email;
END;
CREATE TRIGGER invites_resumed AFTER UPDATE OF revoked_at ON invites
WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'restored_at_required') WHERE NEW.restored_at IS NULL OR NEW.restored_at < OLD.revoked_at;
  UPDATE pauses SET ended_at = NEW.restored_at
    WHERE ended_at IS NULL AND user_id IN (SELECT id FROM users WHERE invite_email = NEW.email);
END;

INSERT INTO pledge_texts (version, text, created_at)
VALUES (2, 'جدد توبتك ونيتك في حفظ القرآن ومراجعته، وتعهد أمام الله صدقك في حفظه ومراجعته لوجهه الكريم.', 0);
