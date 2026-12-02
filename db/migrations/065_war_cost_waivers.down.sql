-- 065_war_cost_waivers.down.sql
-- Drops the waiver-logged markers. Run it BEFORE rolling the code back past 065: a server
-- that predates the table won't start against a database at version 65. With the markers
-- gone, the new code (if it runs again) would post a waived payment's line a second time.
DROP TABLE IF EXISTS war_cost_waivers;
