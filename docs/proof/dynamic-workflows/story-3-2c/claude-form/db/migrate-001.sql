-- Migration 001: rename table users to accounts.

-- Rename the table only. Column names stay as they are.
ALTER TABLE users RENAME TO accounts;

-- Keep the old_email column for one release. Do not drop it in this migration.
-- No DROP COLUMN statement here.

-- Keep the v1 API route for one release. This is an application change, not a database change, so this migration does nothing for it.
