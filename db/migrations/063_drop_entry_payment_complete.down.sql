-- Re-adds the column as migration 016 defined it. Every existing row reads TRUE,
-- which is what 062 left behind; the column's old FALSE values are not restored.
ALTER TABLE war_participants
  ADD COLUMN entry_payment_complete BOOLEAN NOT NULL DEFAULT TRUE;
