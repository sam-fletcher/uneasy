//go:build integration

// handler/prologue_round_boundary_integration_test.go — the chat boundary that opens Prologue
// rounds 2 and 3 (owner, 2026-12-24, "Points replace ANY: the screens"): posted by the claim
// that ends the round before, after that round's reveal if it has one, and never for round 3's
// end. That a rolled-back claim sends neither is broadcast_after_commit_integration_test.go's
// "prologue choose (a make and ANY)", which ends round 1.

package handler

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

const roundStartedCode = "prologue.round_started"

// posts is the table's whole feed, oldest first.
func (h *roundsHarness) posts() []dbgen.ScenePost {
	h.t.Helper()
	posts, err := h.q.ListGamePosts(h.t.Context(), h.game.ID)
	require.NoError(h.t, err)
	slices.SortFunc(posts, func(a, b dbgen.ScenePost) int { return int(a.ID - b.ID) })
	return posts
}

// Every round's last claim, at the smallest table and the largest: rounds 2 and 3 open with one
// boundary each, the last post of the claim that ends the round before (so after its reveal),
// and round 3's end has none.
func TestPrologueRoundBoundary_OpensRoundsTwoAndThree(t *testing.T) {
	for _, n := range []int{2, maxPlayersPerGame} {
		t.Run(fmt.Sprintf("%d players", n), func(t *testing.T) {
			h := newRoundsHarness(t, n)
			var want []string
			for round := range prologueRounds {
				for seat := range n {
					assert.Equal(t, want, h.postBodies(roundStartedCode), "none before a round's last claim")
					pick := devProloguePicks[round][seat]
					tile := gamepkg.FindPrologueChoiceByID(pick.sheet, pick.tile)
					require.NotNil(t, tile, "%s %s", pick.sheet, pick.tile)
					h.expectOK(claimReq{player: seat, sheet: pick.sheet, tile: *tile})
				}
				if round+1 == prologueRounds {
					break
				}
				want = append(want, fmt.Sprintf("Round %d", round+2))
				require.Equal(t, want, h.postBodies(roundStartedCode))
				last := h.posts()[len(h.posts())-1]
				require.NotNil(t, last.SystemCode)
				assert.Equal(t, roundStartedCode, *last.SystemCode, "after the round's claims and its reveal")
				assert.Equal(t, model.SeverityBoundary, last.Severity, "drawn as a row's boundary is")
				assert.JSONEq(t, fmt.Sprintf(`{"round":%d}`, round+2), string(last.SystemData),
					"the round number and nothing about any peer")
			}
			assert.Equal(t, want, h.postBodies(roundStartedCode), "round 3's end opens nothing")
			reveals := h.postBodies("prologue.round_ended")
			require.NotEmpty(t, reveals)
			for _, line := range reveals {
				assert.NotContains(t, line, "is over", "the boundary says the round changed")
			}
		})
	}
}

// A round in which nobody gained a peer has no reveal, and still has its boundary.
func TestPrologueRoundBoundary_ARoundWithNoNewPeer(t *testing.T) {
	h := newRoundsHarness(t, 2)
	noHearts := slices.DeleteFunc(disjointTiles(t, 5), func(tile gamepkg.PrologueChoice) bool {
		return slices.ContainsFunc(tile.Cards[:], func(c gamepkg.Card) bool { return c.Suit == gamepkg.SuitHearts })
	})
	require.GreaterOrEqual(t, len(noHearts), 2)
	h.expectOK(pair(0, noHearts[0]))
	h.expectOK(pair(1, noHearts[1]))

	assert.Empty(t, h.postBodies("prologue.round_ended"))
	assert.Equal(t, []string{"Round 2"}, h.postBodies(roundStartedCode))
}

// Both of a round's last claims arriving together open the next round once.
func TestPrologueRoundBoundary_TwoLastClaimsAtOnce(t *testing.T) {
	tiles := disjointTiles(t, 2)
	// Many games: the race is a matter of timing.
	for i := range 20 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			h.events()
			for _, r := range h.claimTogether(pair(0, tiles[0]), pair(1, tiles[1])) {
				require.Equal(t, http.StatusOK, r.code, r.body)
			}
			assert.Equal(t, []string{"Round 2"}, h.postBodies(roundStartedCode))
			posts := h.posts()
			assert.Equal(t, roundStartedCode, *posts[len(posts)-1].SystemCode, "after both claims' lines")
			sent := 0
			for _, f := range h.events() {
				if strings.Contains(f, roundStartedCode) {
					sent++
				}
			}
			assert.Equal(t, 1, sent, "and the table hears it once")
		})
	}
}
