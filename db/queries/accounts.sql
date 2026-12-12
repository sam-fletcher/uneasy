-- sqlc query file for accounts.

-- name: CreateAccount :one
-- A password account. The cast keeps the parameter a plain string: the column
-- is nullable since migration 067 (passkey-only accounts), but this query
-- always writes a hash. CreatePasskeyAccount makes the other kind.
INSERT INTO accounts (username, password_hash, email)
VALUES ($1, sqlc.arg(password_hash)::text, $2)
RETURNING *;

-- name: CreatePasskeyAccount :one
-- An account made with a passkey and no password: password_hash stays NULL, and
-- the user handle the new passkey was made with is stored up front.
INSERT INTO accounts (username, webauthn_user_handle)
VALUES ($1, $2)
RETURNING *;

-- name: EnsureAccount :exec
-- Dev get-or-create in one statement: two parallel seeds that both miss a
-- lookup must not race a plain INSERT into accounts_username_lower. A losing
-- insert waits for the winner's commit, then does nothing; the caller reads
-- the row back with GetAccountByUsername.
INSERT INTO accounts (username, password_hash)
VALUES ($1, sqlc.arg(password_hash)::text)
ON CONFLICT (LOWER(username)) DO NOTHING;

-- name: GetAccountByID :one
SELECT * FROM accounts WHERE id = $1;

-- name: GetAccountByUsername :one
SELECT * FROM accounts WHERE LOWER(username) = LOWER($1);

-- name: UpdateAccountUsername :one
UPDATE accounts SET username = $2, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateAccountEmail :one
UPDATE accounts SET email = $2, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateAccountPassword :one
UPDATE accounts SET password_hash = sqlc.arg(password_hash)::text, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateAccountNotifications :one
-- Turns turn reminders and pings on or off. notify_cadence_hours is kept in step
-- (24 or NULL) for the old server during a deploy, until the column is dropped
-- (docs/work/next/notifications-drop-cadence-column.md).
UPDATE accounts
SET notifications_on = sqlc.arg(notifications_on)::boolean,
    notify_cadence_hours = CASE WHEN sqlc.arg(notifications_on)::boolean THEN 24 END,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateAccountTimeZone :exec
-- The browser's IANA zone, for quiet hours. Callers write only when it differs.
UPDATE accounts SET time_zone = sqlc.arg(time_zone)::text, updated_at = now()
WHERE id = $1;

-- name: GetAccountByWebAuthnHandle :one
-- A passkey login names its account only by the user handle the passkey was
-- made with.
SELECT * FROM accounts WHERE webauthn_user_handle = $1;

-- name: EnsureWebAuthnUserHandle :one
-- Gives the account its user handle the first time it makes a passkey, and
-- returns whichever handle it holds afterwards. COALESCE keeps the first one:
-- every passkey an account owns must carry the same handle, or the ones made
-- under a different handle could never log in.
UPDATE accounts SET webauthn_user_handle = COALESCE(webauthn_user_handle, sqlc.arg(handle)::bytea)
WHERE id = $1
RETURNING webauthn_user_handle;

-- name: LockAccountForPasskeyRemoval :one
-- Serialises passkey removals on one account, so two at once can't both see a
-- second passkey and leave a password-less account with none. NO KEY UPDATE,
-- not UPDATE: plain FOR UPDATE also blocks every insert whose foreign key
-- points at this row (sessions, players), which this lock has no reason to.
SELECT (password_hash IS NOT NULL)::boolean AS has_password
FROM accounts WHERE id = $1
FOR NO KEY UPDATE;
