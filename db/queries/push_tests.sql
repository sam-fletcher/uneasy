-- sqlc query file for push_tests (migration 093): the count behind the five test
-- notifications an account may ask for in an hour (handler/push_at_once.go).

-- name: LockAccountForPush :one
-- Holds the account's row until the transaction ends, so that of two tests asked
-- for at once the second counts after the first has inserted, and both can't be
-- the fifth. A save that deletes an old device takes it first too (storeDevice).
-- NO KEY UPDATE, as LockAccountForPasskeyRemoval has it.
SELECT id FROM accounts WHERE id = $1
FOR NO KEY UPDATE;

-- name: CountRecentPushTestsByAccount :one
SELECT count(*) FROM push_tests
WHERE account_id = $1
  AND created_at > now() - interval '1 hour';

-- name: InsertPushTest :exec
INSERT INTO push_tests (account_id) VALUES ($1);
