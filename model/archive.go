package model

// ArchiveAfterDays is how long a table that hasn't ended can go with no move and
// no chat post before it counts as archived (owner, 2026-12-12). The rule
// itself is the ListGamesWithActivity query (db/queries/games.sql).
const ArchiveAfterDays int32 = 30
