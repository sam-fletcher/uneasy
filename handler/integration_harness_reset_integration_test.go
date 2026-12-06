//go:build integration

package handler

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// truncateAll is the reset every other test leans on, and it no longer uses
// TRUNCATE (see its comment), so pin what TRUNCATE ... RESTART IDENTITY gave:
// every table empty, every sequence back to 1. A reset that left rows behind
// would leak one test's board into the next; one that left the sequences
// running would hand out ids no test was written against.
func TestTruncateAll_EmptiesTheTablesAndRestartsTheSequences(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	first := newTestGame(t, q, 3)
	require.EqualValues(t, 1, first.Game.ID, "a reset database hands out id 1")
	createPlanOnRow(t, q, &first.Game, &first.Players[0], "seek_answers", "esteem", 1)

	truncateAll(t, pool)

	// Every table the catalog lists, not a list written here, so a reset that
	// stopped enumerating some of them is caught too.
	rows, err := pool.Query(ctx, `SELECT table_name FROM information_schema.tables
		WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
		  AND table_name <> 'schema_migrations'`)
	require.NoError(t, err)
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	require.NoError(t, err)
	require.Greater(t, len(tables), 40, "the catalog query found the tables")
	for _, table := range tables {
		var n int
		require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM "`+table+`"`).Scan(&n))
		assert.Zerof(t, n, "%s is empty after the reset", table)
	}
	second := newTestGame(t, q, 2)
	assert.EqualValues(t, 1, second.Game.ID, "the games sequence restarted")
	assert.EqualValues(t, 1, second.Players[0].ID, "the players sequence restarted")
}
