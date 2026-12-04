-- Migration 067: passkeys (WebAuthn) alongside passwords (owner, 2026-12-03).
--
-- A player can sign up with a name and a passkey and no password, so
-- password_hash becomes nullable: NULL means "this account has no password",
-- and password login refuses it. A password can be added later on Profile, or
-- set by the operator-run reset link, which is the way back from a lost passkey.
--
-- webauthn_user_handle is the opaque per-account id handed to the passkey
-- (the WebAuthn "user handle"). A passkey login returns it, and it is how the
-- server finds the account without the player typing a name. Random bytes,
-- never the account id or name; set once, the first time the account makes a
-- passkey, and shared by every passkey the account owns.
ALTER TABLE accounts
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD COLUMN webauthn_user_handle BYTEA UNIQUE;

-- One row per passkey. Nothing here is biometric: Face ID or a fingerprint is
-- checked on the device, and the server only ever learns that it passed. Every
-- column is read by something:
--   credential_id  the id the device gave the passkey; a login names it.
--   public_key     the public half of the key pair; a login's signature is
--                  checked against it.
--   sign_count     the device's counter; a hardware key's goes up, and one
--                  that goes backwards suggests a cloned key. Synced passkeys
--                  (iCloud Keychain, Google) always report 0.
--   flags          the authenticator-data flags byte: user present, user
--                  verified, backup eligible, backed up. The library refuses a
--                  login whose backup-eligible bit changed.
--   transports     how the browser can reach the device (internal, hybrid,
--                  usb...), handed back when the account adds another passkey
--                  so the browser knows where to look for one it already has.
--   created_at, last_used_at  Profile's "Added ... · last used ..." line;
--                  last_used_at is NULL until the passkey first logs in.
-- Not kept, though the device sends them: the provider's model id (AAGUID)
-- and the attestation format. The library reads them only to vet makes of
-- device against a metadata service, which this app doesn't do.
CREATE TABLE passkeys (
  id                 BIGSERIAL   PRIMARY KEY,
  account_id         BIGINT      NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  credential_id      BYTEA       NOT NULL UNIQUE,
  public_key         BYTEA       NOT NULL,
  sign_count         BIGINT      NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  flags              SMALLINT    NOT NULL CHECK (flags BETWEEN 0 AND 255),
  transports         TEXT[]      NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at       TIMESTAMPTZ
);
CREATE INDEX passkeys_account ON passkeys (account_id);
