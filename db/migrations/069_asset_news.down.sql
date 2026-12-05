-- 069_asset_news.down.sql
-- Drops the changed-asset dots' news and markers (see the up migration). Safe
-- only with code that predates 069, which never reads these tables.

DROP TABLE IF EXISTS player_retinue_seen;
DROP TABLE IF EXISTS player_asset_seen;
DROP TABLE IF EXISTS asset_news;
