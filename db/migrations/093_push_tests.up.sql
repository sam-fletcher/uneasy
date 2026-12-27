-- 093_push_tests.up.sql
-- One row per test notification an account asks for, so that five an hour can be
-- counted (handler/push_at_once.go; docs/decisions/notification-help.md). Nothing
-- else reads it, and no row is deleted: an account can add at most five an hour.
--
-- The foreign key is ON DELETE SET NULL, as render_crash_reports.account_id is
-- (060): deleting an account is not held up by these rows.

CREATE TABLE push_tests (
  id          BIGSERIAL   PRIMARY KEY,
  account_id  BIGINT      REFERENCES accounts(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX push_tests_account_recent
  ON push_tests (account_id, created_at);
