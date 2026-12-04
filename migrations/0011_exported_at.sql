-- When the user last downloaded their record in full; a week later the app reminds them to keep a copy.
ALTER TABLE users ADD COLUMN exported_at INTEGER;
