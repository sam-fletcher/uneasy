-- Migration 062: an outsider joins a war only in the cost of battle, and joins
-- and pays in one action (owner, 2026-11-30). The "joining, entry to pay" stage
-- goes. This migration only tidies the pending joiners a live game may hold; the
-- column war_participants.entry_payment_complete STAYS, unused. Dropping it in the
-- same deploy would break the old container while it still serves (Railway runs
-- both side by side, and the old binary's queries name the column) and a code
-- revert. A later migration drops it (docs/work/next/drop-entry-payment-complete.md).
--
-- Two cases of pending joiner (entry_payment_complete = FALSE):
--
--   * Paid nothing: no break or leverage was made for them, so nothing is lost by
--     sending them back outside. They can join at a row's cost of battle like
--     anyone else. Deleted. (The log said they joined; nothing now says they left.)
--   * Paid against some opponents, not all: dropping them would undo breaks already
--     made, so they stay and become ordinary participants. Their entry payments are
--     battle_cost rows for the row they were made on; the cost of battle counts only
--     the row being played, so on that row they count against those opponents and
--     owe the rest, and on any later row they owe the full cost like anyone in the war.
DELETE FROM war_participants wp
WHERE wp.entry_payment_complete = FALSE
  AND NOT EXISTS (
    SELECT 1 FROM war_battle_costs bc
    WHERE bc.war_id = wp.war_id AND bc.payer_id = wp.player_id AND bc.is_entry
  );

UPDATE war_participants SET entry_payment_complete = TRUE
WHERE entry_payment_complete = FALSE;
