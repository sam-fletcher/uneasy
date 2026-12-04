-- 068_tones_seen.up.sql
-- The Tones row in the chat header carries a blue "new" dot when someone
-- changes a tone, and it clears when the player opens the Tones sheet (ruled
-- 2026-12-04). Like Laws and Rumors (058) and the podium (064) it needs a
-- marker held on the server per player, so the dot agrees across devices.
-- Two halves:
--
--   1. A revision number on every tone. `rev` is drawn from one sequence when a
--      topic is added and again whenever a write actually changes its status
--      (a write that sets the status it already has draws nothing, so a no-op
--      cannot light a dot). "Newer than your marker" then means "added or
--      changed since you looked". The game's latest tones revision is
--      max(rev) over its topics, never stored separately. Topics seeded with a
--      game, and every topic that exists today, keep rev 0: nothing has changed
--      yet, so nothing is new.
--
--   2. The marker itself, a column on the private per-player table
--      player_laws_rumors_seen, never on players: raw players rows go to every
--      player in the game, and nothing selects this table into a response except
--      the viewer's own row (see 058). Tones are anonymous by design: no tone
--      has an author and no log post is made. The revision is a bare counter
--      and the marker is private, so neither can name who changed a tone.
--
-- Backfill: none is needed, and that is the point of rev 0. Every existing
-- topic has rev 0, so max(rev) is 0 for every running game, and a player with
-- no marker (or the new column's default, 0) reads "seen 0 of 0": no dot lights
-- anywhere on deploy. The first real change after deploy draws rev 1 or more.
-- (integration test: TestTonesSeen_ExistingGamesStartWithoutADot)
--
-- One-way door: the down migration drops the column and the revisions, losing
-- every player's marker. Dropping them only costs a dot: once the migration is
-- re-applied, every topic is back at rev 0 and every marker at 0, so nothing
-- lights. But the code that came with this selects both columns (the topic
-- list and GetLawsRumorsSeen), so the down migration is safe only paired with
-- code that predates it.

CREATE SEQUENCE tone_rev_seq;

ALTER TABLE tone_topics ADD COLUMN rev BIGINT NOT NULL DEFAULT 0;

ALTER TABLE player_laws_rumors_seen ADD COLUMN tones_seen_rev BIGINT NOT NULL DEFAULT 0;
