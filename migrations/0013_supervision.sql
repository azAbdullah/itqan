-- Supervision: a follower sees a student's record and sends one-way notes; the admin decides who may follow.
-- Every existing account stays a student with nothing linked.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'supervisor', 'both'));

-- The student decides whether followers see the written reason of an excuse. Off by default.
ALTER TABLE plan_state ADD COLUMN share_reasons INTEGER NOT NULL DEFAULT 0 CHECK (share_reasons IN (0, 1));

-- When the student's phone saw each wird marked «تم», sent with «إتمام»; shown to the student and followers.
ALTER TABLE days ADD COLUMN reported_at TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(reported_at));

-- A link is never deleted: ending it writes ended_at, so the history of who could see what stays.
CREATE TABLE supervision (
  student_id TEXT NOT NULL REFERENCES users(id),
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  -- 'admin': set by the admin, the student cannot end it. 'student': invited by the student.
  by TEXT NOT NULL CHECK (by IN ('admin', 'student')),
  -- 'pending' until the follower accepts a student's invitation; the admin's links start active.
  status TEXT NOT NULL CHECK (status IN ('pending', 'active')),
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  CHECK (student_id <> supervisor_id),
  PRIMARY KEY (student_id, supervisor_id, created_at)
) STRICT, WITHOUT ROWID;
-- At most one live link between two accounts.
CREATE UNIQUE INDEX supervision_live ON supervision(student_id, supervisor_id) WHERE ended_at IS NULL;
CREATE INDEX supervision_by_supervisor ON supervision(supervisor_id) WHERE ended_at IS NULL;
CREATE TRIGGER supervision_no_delete BEFORE DELETE ON supervision
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
-- Only the status may move forward and the end be written, once.
CREATE TRIGGER supervision_fixed BEFORE UPDATE ON supervision
WHEN NEW.student_id IS NOT OLD.student_id OR NEW.supervisor_id IS NOT OLD.supervisor_id OR NEW.by IS NOT OLD.by
  OR NEW.created_at IS NOT OLD.created_at OR OLD.ended_at IS NOT NULL
  OR (OLD.status = 'active' AND NEW.status <> 'active')
BEGIN
  SELECT RAISE(ABORT, 'supervision_fixed');
END;

-- One-way notes from a follower to a student, shown until the student marks them read.
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  student_id TEXT NOT NULL REFERENCES users(id),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  created_at INTEGER NOT NULL,
  read_at INTEGER
) STRICT;
CREATE INDEX notes_unread ON notes(student_id) WHERE read_at IS NULL;
CREATE INDEX notes_sent ON notes(supervisor_id, created_at);
CREATE TRIGGER notes_no_delete BEFORE DELETE ON notes
BEGIN
  SELECT RAISE(ABORT, 'append_only');
END;
CREATE TRIGGER notes_fixed BEFORE UPDATE ON notes
WHEN NEW.id IS NOT OLD.id OR NEW.supervisor_id IS NOT OLD.supervisor_id OR NEW.student_id IS NOT OLD.student_id
  OR NEW.text IS NOT OLD.text OR NEW.created_at IS NOT OLD.created_at OR OLD.read_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'notes_fixed');
END;
