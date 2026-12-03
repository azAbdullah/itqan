-- What the user wrote when taking the excuse; shown to the user only.
ALTER TABLE days ADD COLUMN excuse_reason TEXT CHECK (excuse_reason IS NULL OR length(excuse_reason) BETWEEN 1 AND 300);
