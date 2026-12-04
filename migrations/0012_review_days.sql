-- Days in a review cycle: 6 like Tikrar, or 7. A change starts with the next cycle; the running one keeps its parts.
ALTER TABLE plan_state ADD COLUMN review_days INTEGER NOT NULL DEFAULT 6 CHECK (review_days IN (6, 7));
