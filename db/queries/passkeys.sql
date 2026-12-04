-- sqlc query file for passkeys (migration 067). Only public keys and their
-- bookkeeping live here; see the migration for what each column is.

-- name: CreatePasskey :one
INSERT INTO passkeys (account_id, credential_id, public_key, sign_count, flags, transports)
VALUES ($1, $2, $3, $4, $5, sqlc.arg(transports)::text[])
RETURNING *;

-- name: ListPasskeysByAccount :many
SELECT * FROM passkeys WHERE account_id = $1 ORDER BY created_at, id;

-- name: CountPasskeysByAccount :one
SELECT COUNT(*) FROM passkeys WHERE account_id = $1;

-- name: UpdatePasskeyAfterLogin :exec
-- What a login changes: the device's counter and flags (the library checks
-- both against the next login), and when it was last used.
UPDATE passkeys SET sign_count = $2, flags = $3, last_used_at = now()
WHERE id = $1;

-- name: DeletePasskey :execrows
-- Scoped to the account, so one player can never remove another's passkey.
DELETE FROM passkeys WHERE id = $1 AND account_id = $2;
