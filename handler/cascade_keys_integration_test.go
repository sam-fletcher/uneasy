//go:build integration

// handler/cascade_keys_integration_test.go — reads the migrated schema and holds
// every table that belongs to a game to cascading foreign keys.
package handler

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ownedTables is the CTE of every table that belongs to a game: games, and any
// table with a foreign key to one of these, however far down.
const ownedTables = `
WITH RECURSIVE owned(oid) AS (
  SELECT 'public.games'::regclass::oid
  UNION
  SELECT c.conrelid FROM pg_constraint c JOIN owned o ON c.confrelid = o.oid
  WHERE c.contype = 'f'
)`

// uncascadedKeys are the foreign keys of a game-owned table that may do something
// other than cascade, keyed "table.column", each with the delete rule it has and
// why that is safe.
var uncascadedKeys = map[string]struct{ onDelete, why string }{
	"games.facilitator_id": {"NO ACTION", "points from the game to one of its own players: " +
		"the games row is already gone when the players cascade, and a player alone must not be " +
		"deleted while the game names them"},
	"games.focus_player_id": {"NO ACTION", "as games.facilitator_id"},
	"players.account_id": {"NO ACTION", "an account is not part of a game; " +
		"deleting one that still holds a seat is refused"},
	"scene_posts.scene_id": {"SET NULL", "a post outlives its scene, and cascades with its game"},
	"player_cards.moved_choice_id": {"SET NULL", "a card outlives the claim that moved it, " +
		"and cascades with its game"},
	"truths.author_id": {"SET NULL", "a truth names its plan's preparer, not its author, so it stays " +
		"without one (migration 083); it cascades with its game"},
	"laws.text_author_id": {"SET NULL", "who typed an entry only decides who may edit it " +
		"(migration 090): without them it stays, editable by nobody; it cascades with its game"},
	"laws.addendum_author_id": {"SET NULL", "as laws.text_author_id"},
	"rumors.author_id":        {"SET NULL", "as laws.text_author_id"},
	"feedback_submissions.account_id": {"SET NULL", "a report to the owner outlives its account " +
		"(migration 046)"},
	"feedback_submissions.game_id": {"SET NULL", "a report to the owner outlives its game " +
		"(migration 046)"},
	"render_crash_reports.account_id": {"SET NULL", "a crash record outlives its account " +
		"(migration 060)"},
	"render_crash_reports.game_id": {"SET NULL", "a crash record outlives its game (migration 060)"},
}

// TestGameOwnedForeignKeys_Cascade fails on a foreign key of a game-owned table
// that doesn't cascade, the one to games or any other. Postgres checks a NO
// ACTION key as a game's delete walks the cascade, not at the end, so one
// leftover edge can fail the delete depending on the order it visits rows
// (migration 041). TestDeleteGame_CascadesAndIsolates deletes a filled game, but
// only fills the tables it lists; this reads the schema, so a new table can't
// escape it.
func TestGameOwnedForeignKeys_Cascade(t *testing.T) {
	pool := openTestDB(t)
	ctx := context.Background()

	rows, err := pool.Query(ctx, ownedTables+`
		SELECT t.relname || '.' || string_agg(a.attname, ',' ORDER BY k.n) AS key,
		       CASE c.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL'
		            WHEN 'd' THEN 'SET DEFAULT' WHEN 'r' THEN 'RESTRICT' ELSE 'NO ACTION' END
		FROM pg_constraint c
		JOIN owned o ON o.oid = c.conrelid
		JOIN pg_class t ON t.oid = c.conrelid
		CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, n)
		JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
		WHERE c.contype = 'f'
		GROUP BY c.oid, t.relname, c.confdeltype
		ORDER BY 1`)
	require.NoError(t, err)

	var key, onDelete string
	cascading := 0
	allowed := map[string]bool{}
	_, err = pgx.ForEachRow(rows, []any{&key, &onDelete}, func() error {
		if onDelete == "CASCADE" {
			cascading++
			return nil
		}
		entry, ok := uncascadedKeys[key]
		if assert.Truef(t, ok, "%s is ON DELETE %s: a game-owned table's keys cascade. "+
			"Add ON DELETE CASCADE in the migration, or add the key to uncascadedKeys with "+
			"why deleting a game still works", key, onDelete) {
			assert.Equalf(t, entry.onDelete, onDelete, "%s is allowed as ON DELETE %s only",
				key, entry.onDelete)
			allowed[key] = true
		}
		return nil
	})
	require.NoError(t, err)

	// A query that found no keys would pass everything above.
	require.Positive(t, cascading, "found no cascading key on any game-owned table")
	for key := range uncascadedKeys {
		assert.Truef(t, allowed[key], "uncascadedKeys lists %s, which the schema no longer has: "+
			"delete the entry", key)
	}

	// A game_id column needs its own key to games. Without one a game's delete
	// reaches the row only by some other key, if the table has one and the row
	// fills it.
	rows, err = pool.Query(ctx, `
		SELECT t.relname, EXISTS (
		  SELECT 1 FROM pg_constraint c
		  WHERE c.contype = 'f' AND c.conrelid = t.oid
		    AND c.confrelid = 'public.games'::regclass AND a.attnum = ANY(c.conkey))
		FROM pg_attribute a
		JOIN pg_class t ON t.oid = a.attrelid
		WHERE t.relnamespace = 'public'::regnamespace AND t.relkind IN ('r', 'p')
		  AND a.attname = 'game_id' AND NOT a.attisdropped
		ORDER BY 1`)
	require.NoError(t, err)
	var table string
	var keyed bool
	columns := 0
	_, err = pgx.ForEachRow(rows, []any{&table, &keyed}, func() error {
		columns++
		assert.Truef(t, keyed, "%s.game_id has no foreign key to games to carry a game's "+
			"delete to its rows", table)
		return nil
	})
	require.NoError(t, err)
	require.Positive(t, columns, "found no game_id column")
}
