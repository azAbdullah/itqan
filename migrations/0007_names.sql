-- Only the address is kept from Google. Names taken from Google before are removed;
-- each user writes their own on the next visit (POST /api/name). No table change: name is NOT NULL and '' means none.
UPDATE users SET name = '';
