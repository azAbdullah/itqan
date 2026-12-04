-- When the user changed their written name (ms). The first name written is not counted;
-- after it, two changes are allowed in any 30 days.
ALTER TABLE users ADD COLUMN name_changes TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(name_changes));
