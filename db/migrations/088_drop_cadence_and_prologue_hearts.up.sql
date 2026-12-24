-- 088_drop_cadence_and_prologue_hearts.up.sql
-- Drops what two earlier changes kept for a deploy to roll over. Nothing the server runs reads any of it.
--
-- accounts.notify_cadence_hours: migration 080 made the reminder ladder read notifications_on and
-- kept this column in step (24 = on, NULL = off) only for the server that was being replaced. The
-- account JSON no longer returns it, and PATCH /api/accounts/me no longer takes it.
--
-- prologue_committed_hearts (migration 024) and prologue_track_done: the points ranking (the Prologue's
-- ranking) stopped reading and writing both, and only the server it replaced ever wrote them. Games parked
-- mid-Prologue lose nothing: the committed hearts were read only to rank, and the ranking is now points.
--
-- One-way door: once this runs, the data in these is gone, and reverting the code does not bring it back.
-- The down migration recreates the two tables empty and refills the column from notifications_on. A deploy
-- may cost a refresh or a second tap while the old server is still answering (owner ruling,
-- docs/decisions/hosting-and-operations.md, 2026-12-08).
--
-- No view reads any of them (082's revisable_secrets and 086's game_chat_windows name other tables only).
--
-- Order matters for locks. A migration file runs as one transaction, so every lock it takes is held until
-- it commits. The two tables go first: DROP TABLE takes a lock on games, players and player_cards (their
-- foreign keys are dropped with the table), and an insert into players waits on accounts for its own
-- foreign key. The column goes last, because DROP COLUMN takes an exclusive lock on accounts, which is the
-- lock an insert into players needs. With the column first, a player insert that already held its players
-- row deadlocked with this migration (two sessions on a scratch database). Tables first removes that clash
-- with accounts. It does not remove every clash: moves that touch both games and players (creating a table,
-- ending a turn), the username change, and the reminder tick (accounts, then players, in one statement) can
-- still deadlock with this migration, within milliseconds. Merge when the server is quiet, and not at :15 or
-- :45, when the reminder tick runs.

-- squawk-ignore ban-drop-table -- deliberate: the points ranking reads and writes neither table, and the server that did is replaced by this deploy
DROP TABLE prologue_committed_hearts;

-- squawk-ignore ban-drop-table -- deliberate: the points ranking reads and writes neither table, and the server that did is replaced by this deploy
DROP TABLE prologue_track_done;

-- squawk-ignore ban-drop-column -- deliberate: no code reads the column, and the server that wrote it is replaced by this deploy
ALTER TABLE accounts DROP COLUMN notify_cadence_hours;
