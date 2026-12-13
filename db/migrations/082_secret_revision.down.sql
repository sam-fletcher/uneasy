DROP VIEW IF EXISTS revisable_secrets;
ALTER TABLE secrets DROP COLUMN IF EXISTS written_row;
