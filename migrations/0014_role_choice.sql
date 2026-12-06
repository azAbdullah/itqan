-- When the account chose what it is (student, follower or both). NULL: not yet, so the app asks once,
-- old accounts included. The admin's change counts as chosen.
ALTER TABLE users ADD COLUMN role_chosen_at INTEGER;
