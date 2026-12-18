-- Accounts created by the admin Excel import get a temporary password.
-- must_change_password = true until the user changes or resets it.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN users.must_change_password IS 'True for accounts that still use a temporary password (e.g. created by the student import)';
