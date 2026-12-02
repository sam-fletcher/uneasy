-- sqlc query file for accounts.

-- name: CreateAccount :one
INSERT INTO accounts (username, password_hash, email)
VALUES ($1, $2, $3)
RETURNING *;

-- name: EnsureAccount :exec
-- Dev get-or-create in one statement: two parallel seeds that both miss a
-- lookup must not race a plain INSERT into accounts_username_lower. A losing
-- insert waits for the winner's commit, then does nothing; the caller reads
-- the row back with GetAccountByUsername.
INSERT INTO accounts (username, password_hash)
VALUES ($1, $2)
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
UPDATE accounts SET password_hash = $2, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateAccountNotifyCadence :one
-- $2 may be NULL (notifications off) — callers must be presence-aware so a
-- caller-supplied null is distinguishable from "field omitted".
UPDATE accounts SET notify_cadence_hours = $2, updated_at = now()
WHERE id = $1
RETURNING *;
