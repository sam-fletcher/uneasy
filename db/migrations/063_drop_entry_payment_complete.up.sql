-- Migration 063: drop war_participants.entry_payment_complete. Unused since
-- migration 062 (the join-and-pay build, live 2026-11-30): nothing reads or writes
-- it, and every row is TRUE. 062 left it in place so the old container, whose
-- queries name the column, kept working while a deploy rolled out.
ALTER TABLE war_participants DROP COLUMN entry_payment_complete;
