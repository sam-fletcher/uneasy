//go:build integration

package handler

// push_archived_integration_test.go — the notification tick and archived tables,
// and the app-icon count each push carries (owner, 2026-12-12).

import (
	"context"
	"log/slog"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// archive ages a table past model.ArchiveAfterDays. Archived is measured against
// the database's clock, not the tick's slot.
func (g *ladderGame) archive(tg testGame) {
	g.t.Helper()
	g.exec(`UPDATE games SET created_at = now() - make_interval(days => $2::int) WHERE id = $1`,
		tg.Game.ID, model.ArchiveAfterDays+1)
	g.exec(`UPDATE scene_posts SET created_at = now() - make_interval(days => $2::int) WHERE game_id = $1`,
		tg.Game.ID, model.ArchiveAfterDays+1)
}

// revive is a chat post, which un-archives a table.
func (g *ladderGame) revive(tg testGame) {
	g.t.Helper()
	_, err := g.q.CreatePlayerMessage(context.Background(), dbgen.CreatePlayerMessageParams{
		GameID: tg.Game.ID, AuthorID: &tg.Players[1].ID, Body: "anyone there?",
	})
	require.NoError(g.t, err)
}

func TestNotificationTick_AnArchivedTableIsNeitherRemindedNorListed(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	g.archive(b)
	before := g.rowOf(bSeat.ID)

	g.tick(g.at("13 11:15"))

	got := g.sent.all()
	require.Len(t, got, 1)
	assert.Equal(t, "game-"+itoa(g.tg.Game.ID), got[0].payload.Tag, "the live table only")
	assert.Contains(t, got[0].payload.Body, g.tg.Players[1].DisplayName)
	assert.NotContains(t, got[0].payload.Body, b.Players[1].DisplayName)
	assert.Equal(t, 1, got[0].payload.Badge)
	assert.EqualValues(t, 1, g.row().Step, "the live table moves on")
	assert.Equal(t, before, g.rowOf(bSeat.ID), "the archived wait is left exactly as it was")
}

// With nothing but an archived table there is no push at all, and no amount of
// ticking moves it.
func TestNotificationTick_AnArchivedTableAloneSendsNothing(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	g.archive(g.tg)
	before := g.row()

	assert.Empty(t, g.walk("13 10:45", "22 10:15"))
	assert.Equal(t, before, g.row())
	assert.Empty(t, g.stats(), "not counted as skipped")
}

// An archived table skips before the used-lately check, so it is never counted
// as a skipped reminder.
func TestNotificationTick_AnArchivedTableUsedLatelyIsNotCountedAsSkipped(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	g.archive(g.tg)
	slot := g.at("13 11:15")
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)

	g.tick(slot)

	assert.EqualValues(t, 0, g.row().Step)
	assert.Empty(t, g.stats())
}

func TestNotificationTick_AnArchivedTableDoesNotRideAlong(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		bSeat.ID, slot.Add(time.Hour))
	g.archive(b)

	g.tick(slot)

	require.Len(t, g.sent.all(), 1)
	assert.NotContains(t, g.sent.all()[0].payload.Body, b.Players[1].DisplayName)
	assert.EqualValues(t, 2, g.rowOf(bSeat.ID).Step)
}

// A table that comes back to life carries on up the ladder from where it was.
func TestNotificationTick_ARevivedTableCarriesOnItsLadder(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	g.walk("13 10:15", "13 11:15")
	g.archive(g.tg)
	require.Empty(t, g.walk("13 11:45", "14 10:15"))

	g.revive(g.tg)

	assert.Equal(t, []string{"Tue 14 10:45"}, g.walk("14 10:45", "14 10:45"))
	assert.EqualValues(t, 2, g.row().Step)
	assert.Equal(t, "Uneasy — still your move", g.sent.all()[1].payload.Title)
}

// The count on the app icon: every table waiting on the player, muted ones
// included; archived and ended ones not.
func TestNotificationTick_TheBadgeCountsMutedButNotArchivedOrEndedTables(t *testing.T) {
	g := newLadderGame(t)
	_, mutedSeat := g.secondTable()
	archivedTable, _ := g.secondTable()
	ended, _ := g.secondTable()
	g.secondTable()
	g.tick(g.at("13 10:15"))
	g.exec(`UPDATE pending_notifications SET muted = TRUE WHERE player_id = $1`, mutedSeat.ID)
	g.archive(archivedTable)
	require.NoError(t, g.q.SetGamePhase(context.Background(),
		dbgen.SetGamePhaseParams{ID: ended.Game.ID, Phase: model.PhaseEnded}))

	g.tick(g.at("13 11:15"))

	require.Len(t, g.sent.all(), 1)
	got := g.sent.all()[0].payload
	assert.Equal(t, "Uneasy — your move at 2 tables", got.Title, "the listing leaves the muted one out")
	assert.Equal(t, 3, got.Badge)
	assert.EqualValues(t, 0, g.rowOf(mutedSeat.ID).Step, "a muted wait is counted, not reminded")
}

// A push sent only for a ping carries the count too, here a muted table's.
func TestPingTick_ThePushCarriesTheBadge(t *testing.T) {
	ps := newPingScene(t, 2)
	ctx := context.Background()
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	ps.age(t, idOf(out))
	store := db.NewStore(ps.pool)
	require.NoError(t, ps.q.UpsertPendingNotification(ctx, dbgen.UpsertPendingNotificationParams{
		GameID: ps.tg.Game.ID, PlayerID: ps.pid(1),
		Slot: slotTime(time.Now()), DueAt: slotTime(time.Now().Add(-time.Hour)),
	}))
	_, err := ps.pool.Exec(ctx, `UPDATE pending_notifications SET muted = TRUE WHERE player_id = $1`, ps.pid(1))
	require.NoError(t, err)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	require.Len(t, sent.all(), 1)
	assert.Equal(t, mentionTitle, sent.all()[0].payload.Title)
	assert.Equal(t, 1, sent.all()[0].payload.Badge)
}

// A ping on an archived table is stamped and never sent, so it can't turn up
// when the table comes back.
func TestPingTick_APingOnAnArchivedTableIsClaimedAndNeverSent(t *testing.T) {
	ps := newPingScene(t, 2)
	ctx := context.Background()
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)
	ps.age(t, id)
	g := &ladderGame{t: t, pool: ps.pool, q: ps.q}
	g.archive(ps.tg)
	store := db.NewStore(ps.pool)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	assert.Empty(t, sent.all())
	assert.True(t, ps.announced(t, id, ps.pid(1)))

	g.revive(ps.tg)
	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now().Add(2*time.Hour))
	for _, p := range sent.all() {
		assert.NotContains(t, p.payload.Body, "mentioned you")
	}
}

// An archived table's ping beside a live table's reminder is left off it.
func TestNotificationTick_AnArchivedTablesPingJoinsNoPush(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	post, err := g.q.CreatePlayerMessage(context.Background(), dbgen.CreatePlayerMessageParams{
		GameID: b.Game.ID, AuthorID: &b.Players[1].ID, Body: "you there?",
	})
	require.NoError(t, err)
	g.exec(`INSERT INTO post_mentions (post_id, player_id, created_at) VALUES ($1, $2, $3)`,
		post.ID, bSeat.ID, slot.Add(-2*time.Hour))
	g.archive(b)

	g.tick(slot)

	require.Len(t, g.sent.all(), 1)
	got := g.sent.all()[0].payload
	assert.NotContains(t, got.Body, "mentioned you")
	assert.NotContains(t, got.Body, b.Players[1].DisplayName)
}

// statementCounter counts the statements sqlc names name.
type statementCounter struct {
	name string
	n    atomic.Int64
}

func (c *statementCounter) TraceQueryStart(
	ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData,
) context.Context {
	if strings.Contains(data.SQL, "-- name: "+c.name+" ") {
		c.n.Add(1)
	}
	return ctx
}

func (c *statementCounter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// Which tables are archived is one statement for the whole tick, however many
// tables and accounts it covers, and none when there is nothing to push about.
func TestNotificationTick_ReadsArchivedTablesOncePerTick(t *testing.T) {
	g := newLadderGame(t)
	g.secondTable()
	g.secondTable()
	other := newTestGame(t, g.q, 2)
	subscribeDevice(t, g.q, other.Players[0].AccountID, "https://push.test/other")

	cfg, err := pgxpool.ParseConfig(os.Getenv(testDBURLEnv))
	require.NoError(t, err)
	counter := &statementCounter{name: "ListGamesWithActivity"}
	cfg.ConnConfig.Tracer = counter
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)
	g.store = db.NewStore(pool)

	g.tick(g.at("13 10:15")) // the waits are made; nothing is due
	assert.EqualValues(t, 0, counter.n.Load())

	g.tick(g.at("13 11:15"))
	assert.EqualValues(t, 1, counter.n.Load())
	assert.Len(t, g.sent.all(), 2)
}
