-- When the account chose what it is (student, follower or both). NULL: not yet, so the app asks once,
-- old student accounts included. The admin's change counts as chosen.
ALTER TABLE users ADD COLUMN role_chosen_at INTEGER;
-- An account the admin already made a follower or both counts as having chosen (owner, Dec 6).
UPDATE users SET role_chosen_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000 WHERE role <> 'student';
