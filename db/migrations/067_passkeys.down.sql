-- Back to password-only accounts. An account made with a passkey and no
-- password would have no way in afterwards, and NOT NULL can't be restored
-- over it, so the down migration refuses while any exists: give each one a
-- password first (the reset link does it).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM accounts WHERE password_hash IS NULL) THEN
    RAISE EXCEPTION 'accounts without a password exist; set one for each before migrating down';
  END IF;
END $$;

DROP TABLE passkeys;
ALTER TABLE accounts
  DROP COLUMN webauthn_user_handle,
  ALTER COLUMN password_hash SET NOT NULL;
