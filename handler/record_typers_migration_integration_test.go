//go:build integration

// handler/record_typers_migration_integration_test.go — migration 090's backfill:
// only an entry on its game's current row is given a typer, and only where what is
// stored proves who it was. A wrong name is worse than none: it hands one player's
// words to another to rewrite.

package handler

import (
	"context"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/gametest"
	"uneasy/model"
)

// backfillGame is a game on row 3 to write entries into as the server before 090
// did: by SQL, since the queries now name the new columns.
type backfillGame struct {
	t    *testing.T
	pool *pgxpool.Pool
	q    *dbgen.Queries
	tg   testGame
}

func (g backfillGame) insert(query string, args ...any) (id int64) {
	g.t.Helper()
	require.NoError(g.t, g.pool.QueryRow(context.Background(), query+" RETURNING id", args...).Scan(&id))
	return id
}

func (g backfillGame) exec(query string, args ...any) {
	g.t.Helper()
	_, err := g.pool.Exec(context.Background(), query, args...)
	require.NoError(g.t, err)
}

func (g backfillGame) player(seat int) int64 { return g.tg.Players[seat].ID }

// plan is a resolving plan of seat 0's on row, with its saved state.
func (g backfillGame) plan(planType model.PlanType, row int16, saved string) int64 {
	g.t.Helper()
	plan := createPlanOnRow(g.t, g.q, &g.tg.Game, &g.tg.Players[0], planType, model.CategoryEsteem, row)
	g.exec(`UPDATE plans SET status = 'resolving', resolution_data = $2 WHERE id = $1`, plan.ID, saved)
	return plan.ID
}

func (g backfillGame) demand(planID int64) {
	g.t.Helper()
	id := g.plan(model.PlanMakeDemands, g.tg.Game.CurrentRow, "")
	g.exec(`UPDATE plans SET status = 'resolved', result = 'make', targeted_plan_id = $2,
		preparer_id = $3 WHERE id = $1`, id, planID, g.player(1))
}

func (g backfillGame) law(planID any, signatory int) int64 {
	g.t.Helper()
	return g.insert(`INSERT INTO laws (game_id, text, origin_plan_id, signatory_id)
		VALUES ($1, 'A law', $2, $3)`, g.tg.Game.ID, planID, g.player(signatory))
}

func (g backfillGame) rumor(planID, source any) int64 {
	g.t.Helper()
	return g.insert(`INSERT INTO rumors (game_id, text, origin_plan_id, source_player_id)
		VALUES ($1, 'A rumor', $2, $3)`, g.tg.Game.ID, planID, source)
}

func (g backfillGame) typers(table, columns string, id int64) []*int64 {
	g.t.Helper()
	out := make([]*int64, 2)
	dest := []any{&out[0]}
	if table == "laws" {
		dest = append(dest, &out[1])
	}
	require.NoError(g.t, g.pool.QueryRow(context.Background(),
		fmt.Sprintf(`SELECT %s FROM %s WHERE id = $1`, columns, table), id).Scan(dest...))
	return out[:len(dest)]
}

func TestMigration090_Backfill(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	current := backfillGame{t, pool, q, newTestGame(t, q, 3, gametest.WithCurrentRow(3))}
	first := backfillGame{t, pool, q, newTestGame(t, q, 3)}

	t.Cleanup(func() {
		var n int
		require.NoError(t, pool.QueryRow(context.Background(), `SELECT count(*) FROM information_schema.columns
			WHERE table_name = 'rumors' AND column_name = 'author_id'`).Scan(&n))
		if n == 0 {
			runMigrationFile(t, pool, "090_record_typers.up.sql")
		}
	})
	runMigrationFile(t, pool, "090_record_typers.down.sql")

	g := current
	nobody := -1
	type lawCase struct {
		name           string
		id             int64
		text, addendum int // seats, or nobody
	}
	type rumorCase struct {
		name   string
		id     int64
		author int
	}
	var laws []lawCase
	var rumors []rumorCase
	law := func(name string, id int64, text, addendum int) {
		laws = append(laws, lawCase{name, id, text, addendum})
	}
	rumor := func(name string, id int64, author int) { rumors = append(rumors, rumorCase{name, id, author}) }
	decree := func(saved string) int64 { return g.plan(model.PlanProposeDecree, 3, saved) }
	const made, marred = `{"propose_decree":{"outcome":"make"}}`, `{"propose_decree":{"outcome":"mar"}}`

	// Laws. The plans are still resolving, so plans.result is NULL throughout.
	law("a made decree with a third-party signatory", g.law(decree(made), 1), 0, 1)
	law("a marred decree", g.law(decree(marred), 1), nobody, 1)
	law("a decree its preparer signed", g.law(decree(made), 0), 0, 0)
	demanded := decree(made)
	g.demand(demanded)
	law("a preparer-signatory under a demand", g.law(demanded, 0), 0, nobody)
	demandedThird := decree(made)
	g.demand(demandedThird)
	law("a third-party signatory under a demand", g.law(demandedThird, 2), 0, 2)
	law("a decree whose saved state is not JSON", g.law(decree(`{`), 1), nobody, 1)
	law("a decree on a past row", g.law(g.plan(model.PlanProposeDecree, 2, made), 1), nobody, nobody)
	law("a Prologue law a row past it", g.law(nil, 1), nobody, nobody)

	// Rumors.
	rumor("a public source with no plan, a row past the Prologue", g.rumor(nil, g.player(1)), nobody)
	sr := func(saved string) int64 { return g.plan(model.PlanSpreadRumors, 3, saved) }
	rumor("Spread Rumors with a public source", g.rumor(sr(`{}`), g.player(2)), 2)
	rumor("a hidden rumor from a make", g.rumor(sr(`{"spread_rumors":{"rumor_text":"x"}}`), nil), 0)
	counter := sr(fmt.Sprintf(
		`{"spread_rumors":{"counter_rumor_text":"y","counter_rumor_author_id":%d}}`, g.player(1)))
	rumor("a hidden counter-rumor on a parked plan", g.rumor(counter, nil), 1)
	rumor(
		"a counter-rumor with no author saved",
		g.rumor(sr(`{"spread_rumors":{"counter_rumor_text":"y"}}`), nil),
		nobody,
	)
	mar := sr(`{"spread_rumors":{"rumor_text":"x"}}`)
	g.exec(`INSERT INTO dice_rolls (game_id, plan_id, row_number, actor_id, difficulty, result, outcome)
		VALUES ($1, $2, 3, $3, 3, 1, 'mar')`, g.tg.Game.ID, mar, g.player(0))
	rumor("a mar the roll shows and the saved state doesn't", g.rumor(mar, nil), nobody)
	rumor("a counter author who is no player of this game",
		g.rumor(sr(fmt.Sprintf(`{"spread_rumors":{"counter_rumor_author_id":%d}}`, first.player(0))), nil), nobody)
	rumor("Spread Rumors whose saved state is not JSON", g.rumor(sr(`{`), nil), nobody)
	rumor("a hidden rumor on a past row", g.rumor(g.plan(model.PlanSpreadRumors, 2,
		`{"spread_rumors":{}}`), nil), nobody)

	festivity := g.plan(model.PlanHostFestivity, 3, `{}`)
	rumor("a festivity rumor with a source", g.rumor(festivity, g.player(2)), 2)
	rumor("a festivity rumor with none (a mar)", g.rumor(festivity, nil), nobody)
	hosted := g.plan(model.PlanHostFestivity, 3, `{}`)
	g.demand(hosted)
	rumor("a festivity under a demand: a stand-in types the host's", g.rumor(hosted, g.player(0)), nobody)

	// Row 1 still, in the other game: what the Prologue wrote.
	prologueLaw := first.law(nil, 2)
	prologueRumor := first.rumor(nil, first.player(1))

	runMigrationFile(t, pool, "090_record_typers.up.sql")

	seat := func(g backfillGame, s int) *int64 {
		if s == nobody {
			return nil
		}
		id := g.player(s)
		return &id
	}
	for _, c := range laws {
		assert.Equalf(t, []*int64{seat(g, c.text), seat(g, c.addendum)},
			g.typers("laws", "text_author_id, addendum_author_id", c.id), "law: %s", c.name)
	}
	for _, c := range rumors {
		assert.Equalf(t, []*int64{seat(g, c.author)}, g.typers("rumors", "author_id", c.id), "rumor: %s", c.name)
	}
	assert.Equal(t, []*int64{seat(first, 2), seat(first, 2)},
		first.typers("laws", "text_author_id, addendum_author_id", prologueLaw), "a Prologue law on row 1")
	assert.Equal(t, []*int64{seat(first, 1)}, first.typers("rumors", "author_id", prologueRumor),
		"a Prologue rumor on row 1")
}
