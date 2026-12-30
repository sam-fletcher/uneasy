//go:build integration

package handler

// plan_make_war_closed_integration_test.go: nothing is done in a war once the Main Event is
// over (warMovesClosed; RULINGS, Make War). Each move is driven through the served routes:
// it lands in the Main Event, is refused in the Shake-Up and in an ended game having
// changed, sent and said nothing, and is refused too when it was already waiting while the
// phase changed.

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// warMove is one move in a war under way, ready to be sent.
type warMove struct {
	seat  int
	route string
	body  map[string]any
}

// warMoveCases sets up, in a war under way, what each move needs, and returns the move.
var warMoveCases = []struct {
	name  string
	setup func(t *testing.T, w underWay) warMove
}{
	{"pay the cost of battle", func(_ *testing.T, w underWay) warMove {
		return warMove{w.prepIdx, "pay-battle-cost", breakPay(w.enemyID, w.marg)}
	}},
	{"propose peace", func(_ *testing.T, w underWay) warMove {
		return warMove{w.prepIdx, "propose-peace", map[string]any{"terms": "Old borders."}}
	}},
	{"vote on peace", func(t *testing.T, w underWay) warMove {
		terms := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
		return warMove{w.enemy, "vote-peace", map[string]any{"proposal_id": terms, "accepted": true}}
	}},
	{"withdraw peace terms", func(t *testing.T, w underWay) warMove {
		terms := proposePeace(t, w.h, w.planID, w.prepIdx, "Old borders.")
		return warMove{w.prepIdx, "withdraw-peace", map[string]any{"proposal_id": terms}}
	}},
	{"take a surrendered asset", func(t *testing.T, w underWay) warMove {
		pay := breakPay(w.enemyID, w.marg)
		pay["surrender"] = true
		code, body := w.h.payCost(w.prepIdx, w.planID, pay)
		require.Equalf(t, http.StatusOK, code, "surrender: %v", body)
		return warMove{w.enemy, "take-surrender-asset",
			map[string]any{"surrendered_id": w.prepID, "asset_id": w.spareTwin}}
	}},
}

// closedIn is the phases a war move is refused in, with the words for each.
var closedIn = []struct {
	phase model.GamePhase
	words string
}{
	{model.PhaseShakeUp, errWarsClosedShakeUp.Msg},
	{model.PhaseEnded, errGameEnded.Msg},
}

// startShakeUpRow puts the record where the Shake-Up finds it: one past the last row, where
// a war still running has nothing paid.
const startShakeUpRow = publicRecordRowCount + 1

// warRecord is everything a war move could change, and the log.
func (h *planLifecycle) warRecord() string {
	h.t.Helper()
	var out string
	require.NoError(h.t, h.pool.QueryRow(context.Background(), `
		SELECT concat_ws(' | ',
		  (SELECT count(*) FROM scene_posts WHERE game_id = $1),
		  (SELECT string_agg(concat_ws(',', status, end_reason), ';' ORDER BY id) FROM wars WHERE game_id = $1),
		  (SELECT string_agg(concat_ws(',', p.player_id, p.side, p.surrendered_at_row), ';' ORDER BY p.war_id, p.player_id)
		     FROM war_participants p JOIN wars w ON w.id = p.war_id WHERE w.game_id = $1),
		  (SELECT count(*) FROM war_battle_costs c JOIN wars w ON w.id = c.war_id WHERE w.game_id = $1),
		  (SELECT string_agg(r.status, ';' ORDER BY r.id)
		     FROM war_peace_proposals r JOIN wars w ON w.id = r.war_id WHERE w.game_id = $1),
		  (SELECT count(*) FROM war_peace_votes v JOIN war_peace_proposals r ON r.id = v.proposal_id
		     JOIN wars w ON w.id = r.war_id WHERE w.game_id = $1),
		  (SELECT string_agg(concat_ws(',', c.id, c.asset_id, c.fulfilled_at), ';' ORDER BY c.id)
		     FROM war_surrender_claims c JOIN wars w ON w.id = c.war_id WHERE w.game_id = $1),
		  (SELECT string_agg(concat_ws(',', owner_id, is_leveraged, is_destroyed), ';' ORDER BY id)
		     FROM assets WHERE game_id = $1),
		  (SELECT string_agg(m.is_torn::TEXT, ';' ORDER BY m.id)
		     FROM marginalia m JOIN assets a ON a.id = m.asset_id WHERE a.game_id = $1))`,
		h.tg.Game.ID).Scan(&out))
	return out
}

// watch is what another player's open tab is sent from here on, less who is here.
func (h *planLifecycle) watch(seat int) func() []string {
	h.t.Helper()
	table := h.manager.GetOrCreate(h.tg.Game.ID)
	c := hub.NewClient(table, nil, h.tg.Players[seat], slog.Default())
	require.True(h.t, table.Register(c))
	return func() []string { return drainFrames(h.t, table, c) }
}

func assertHeardNothing(t *testing.T, frames []string) {
	t.Helper()
	for _, frame := range frames {
		// A connecting socket is sent who is here, whenever the hub gets to it.
		assert.Containsf(t, frame, `"type":"presence.`, "the table hears nothing")
	}
}

func TestMakeWarMoves_LandInTheMainEventAndAreRefusedAfterIt(t *testing.T) {
	for _, move := range warMoveCases {
		t.Run(move.name, func(t *testing.T) {
			t.Run("main event", func(t *testing.T) {
				w := warUnderWay(t)
				m := move.setup(t, w)
				code, body := w.h.post(m.seat, warRoute(w.planID, m.route), m.body)
				require.Equalf(t, http.StatusOK, code, "%v", body)
			})
			for _, closed := range closedIn {
				t.Run(string(closed.phase), func(t *testing.T) {
					w := warUnderWay(t)
					m := move.setup(t, w)
					w.h.jumpToRow(startShakeUpRow)
					w.h.setPhase(closed.phase)
					heard, before := w.h.watch(3), w.h.warRecord()

					code, body := w.h.post(m.seat, warRoute(w.planID, m.route), m.body)

					require.Equalf(t, http.StatusConflict, code, "%v", body)
					assert.Equal(t, closed.words, body["error"])
					assert.Equal(t, before, w.h.warRecord(), "nothing changed and nothing logged")
					assertHeardNothing(t, heard())
				})
			}
		})
	}
}

// Each move was sent while the phase change was still uncommitted, so a phase read without
// the lock would say the Main Event is on. Each waits, holding nothing of the war, and reads
// the new phase.
func TestMakeWarMoves_AMoveWaitingAsThePhaseChangesIsRefused(t *testing.T) {
	for _, move := range warMoveCases {
		for _, closed := range closedIn {
			t.Run(move.name+"/"+string(closed.phase), func(t *testing.T) {
				w := warUnderWay(t)
				m := move.setup(t, w)
				before := w.h.warRecord()

				got := heldWhile(t, w.h,
					fmt.Sprintf(`SELECT 1 FROM games WHERE id = %d FOR NO KEY UPDATE`, w.h.tg.Game.ID),
					func(tx pgx.Tx) {
						_, err := w.h.pool.Exec(context.Background(),
							`SELECT 1 FROM wars WHERE id = $1 FOR UPDATE NOWAIT`, w.war.ID)
						require.NoError(t, err, "the waiting move holds nothing of the war")
						_, err = tx.Exec(context.Background(),
							`UPDATE games SET phase = $2 WHERE id = $1`, w.h.tg.Game.ID, closed.phase)
						require.NoError(t, err)
					},
					sending(w.h, m.seat, warRoute(w.planID, m.route), m.body))

				require.Equalf(t, http.StatusConflict, got[0].code, "%v", got[0].body)
				assert.Equal(t, closed.words, got[0].body["error"])
				assert.Equal(t, before, w.h.warRecord())
			})
		}
	}
}

// /join-war reads no phase of its own to refuse on: its cost-of-battle window is a row
// state only the Main Event has (mwJoinWindowOpen), and its other window, an open delay
// vote, holds the row. Refused after the Main Event, in the other war moves' words.
func TestMakeWarJoin_IsRefusedAfterTheMainEvent(t *testing.T) {
	setup := func(t *testing.T) (underWay, warMove) {
		t.Helper()
		w := warUnderWay(t)
		joiner := (w.prepIdx + 2) % 5
		_, first := w.h.seedPeerWithMarginalia(joiner, "Joiner's peer")
		return w, warMove{joiner, "join-war", joinBody(game.WarSideEnemy, breakPay(w.prepID, first))}
	}
	t.Run("main event", func(t *testing.T) {
		w, m := setup(t)
		code, body := w.h.post(m.seat, warRoute(w.planID, m.route), m.body)
		require.Equalf(t, http.StatusOK, code, "%v", body)
	})
	for _, closed := range closedIn {
		t.Run(string(closed.phase), func(t *testing.T) {
			w, m := setup(t)
			w.h.jumpToRow(startShakeUpRow)
			w.h.setPhase(closed.phase)
			heard, before := w.h.watch(3), w.h.warRecord()

			code, body := w.h.post(m.seat, warRoute(w.planID, m.route), m.body)

			require.Equalf(t, http.StatusConflict, code, "%v", body)
			assert.Equal(t, closed.words, body["error"])
			assert.Equal(t, before, w.h.warRecord(), "nothing changed and nothing logged")
			assertHeardNothing(t, heard())
		})
	}
}
