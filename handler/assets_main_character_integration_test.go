//go:build integration

// handler/assets_main_character_integration_test.go — the window in which a
// player may replace their main character, and the demote the route refuses
// (RULINGS, Assets and main characters; DECISIONS, "Out-of-turn actions").

package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// mcSwapFixture gives player 0 a main character with the given notes and a
// spare peer to promote, and returns both.
func (h *assetHarness) mcSwapFixture(notes ...string) (mc, spare dbgen.Asset) {
	h.t.Helper()
	ctx := context.Background()
	owner := h.tg.Players[0]
	mc, err := h.q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: owner.ID,
	})
	require.NoError(h.t, err)
	for i, n := range notes {
		_, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
			AssetID: mc.ID, Position: int16(i + 1), Text: n,
		})
		require.NoError(h.t, err)
	}
	spare, err = h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: owner.ID, CreatorID: owner.ID,
		AssetType: model.AssetPeer, Name: "Lady Wenna",
	})
	require.NoError(h.t, err)
	return mc, spare
}

// requireRowState fails unless the table is in the given row state, and its
// row state carries the matching answer about the swap window. The tests below
// assert it first so they can't pass for the wrong reason: a refusal test that
// never reached a closed state, or a swap test that was never in a scene.
func (h *assetHarness) requireRowState(kind model.RowStateKind, swapOpen bool) {
	h.t.Helper()
	rs, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(h.t, err)
	require.Equal(h.t, kind, rs.Kind)
	require.Equal(h.t, swapOpen, rs.MainCharacterSwapOpen)
}

func (h *assetHarness) requireMainCharacter(wantID int64) {
	h.t.Helper()
	mc, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
	})
	require.NoError(h.t, err)
	require.Equal(h.t, wantID, mc.ID)
}

// A swap in a scene works, and tearing the last note destroys the old one.
func TestMainCharacterSwap_OpenInAScene(t *testing.T) {
	h := newAssetHarness(t, 2)
	ctx := context.Background()
	mc, spare := h.mcSwapFixture("loyal, for now", "tired")
	h.requireRowState(model.RowStateSceneSetting, true)

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
		map[string]any{"is_main_character": true, "tear_position": 2})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	h.requireMainCharacter(spare.ID)

	old, err := h.q.GetAssetByID(ctx, mc.ID)
	require.NoError(t, err)
	require.False(t, old.IsDestroyed, "one note was torn and one is left")
	require.False(t, old.IsMainCharacter)
}

func TestMainCharacterSwap_LastNoteDestroysTheOldOne(t *testing.T) {
	h := newAssetHarness(t, 2)
	mc, spare := h.mcSwapFixture("loyal, for now")
	h.requireRowState(model.RowStateSceneSetting, true)

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
		map[string]any{"is_main_character": true, "tear_position": 1})
	require.Equalf(t, http.StatusOK, code, "%v", body)

	old, err := h.q.GetAssetByID(context.Background(), mc.ID)
	require.NoError(t, err)
	require.True(t, old.IsDestroyed)
	h.requireMainCharacter(spare.ID)
}

// Outside the window the route refuses with the one line the retinue shows,
// and nothing changes: no tear, no new main character. Each closed state is a
// case; the allowlist is what keeps a state added later closed.
func TestMainCharacterSwap_RefusedOutsideTheWindow(t *testing.T) {
	cases := []struct {
		name  string
		want  model.RowStateKind
		setup func(h *assetHarness)
	}{
		{"a plan resolving", model.RowStatePlanResolving, func(h *assetHarness) {
			p := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
				model.PlanProposeDecree, model.CategoryEsteem, h.tg.Game.CurrentRow)
			require.NoError(t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
				ID: p.ID, Status: model.PlanResolving,
			}))
		}},
		{"a plan queued to resolve", model.RowStatePlanPending, func(h *assetHarness) {
			createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
				model.PlanProposeDecree, model.CategoryEsteem, h.tg.Game.CurrentRow)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newAssetHarness(t, 2)
			mc, spare := h.mcSwapFixture("loyal, for now", "tired")
			tc.setup(h)
			h.requireRowState(tc.want, false)

			code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
				map[string]any{"is_main_character": true, "tear_position": 1})
			require.Equalf(t, http.StatusConflict, code, "%v", body)
			require.Equal(t, mainCharacterSwapClosedMessage, body["error"])

			h.requireMainCharacter(mc.ID)
			margs, err := h.q.ListMarginaliaByAsset(context.Background(), mc.ID)
			require.NoError(t, err)
			for _, m := range margs {
				require.False(t, m.IsTorn, "a refused swap tears nothing")
			}
		})
	}
}

// "Stop being my main character" left a player with none, and the replacement
// gate then let them pick any peer with no tear.
func TestMainCharacterSwap_DemoteRefused(t *testing.T) {
	h := newAssetHarness(t, 2)
	mc, _ := h.mcSwapFixture("loyal, for now")
	h.requireRowState(model.RowStateSceneSetting, true) // open, so the 400 is the demote refusal and not the gate

	code, body := h.do("PUT", 0, assetPath(mc.ID, "/"), map[string]any{"is_main_character": false})
	require.Equalf(t, http.StatusBadRequest, code, "%v", body)
	h.requireMainCharacter(mc.ID)
}

// A player who has lost their main character chooses a new one only at the
// replacement gate. Until it opens, both routes refuse: promoting a peer and
// conscripting one would otherwise let a player time a new main character
// against a plan's resolution (RULINGS, Assets and main characters, 2026-12-01).

// loseMainCharacter gives player 0's main character to player 1. With withSpare,
// player 0 keeps a spare peer to promote, and it is returned.
func (h *assetHarness) loseMainCharacter(withSpare bool) dbgen.Asset {
	h.t.Helper()
	ctx := context.Background()
	owner := h.tg.Players[0]
	mc, err := h.q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: owner.ID,
	})
	require.NoError(h.t, err)
	var spare dbgen.Asset
	if withSpare {
		spare, err = h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID: h.tg.Game.ID, OwnerID: owner.ID, CreatorID: owner.ID,
			AssetType: model.AssetPeer, Name: "Lady Wenna",
		})
		require.NoError(h.t, err)
	}
	code, body := h.takeAsset(1, mc.ID)
	require.Equalf(h.t, http.StatusOK, code, "%v", body)
	return spare
}

// resolvePlanOnRow puts a plan on the current row into resolution.
func (h *assetHarness) resolvePlanOnRow() {
	h.t.Helper()
	p := createPlanOnRow(h.t, h.q, &h.tg.Game, &h.tg.Players[1],
		model.PlanProposeDecree, model.CategoryEsteem, h.tg.Game.CurrentRow)
	require.NoError(h.t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
		ID: p.ID, Status: model.PlanResolving,
	}))
}

// promoteRoute is the free route: player 0 makes a spare peer their main character.
func (h *assetHarness) promoteRoute(spare dbgen.Asset) (int, map[string]any) {
	return h.do("PUT", 0, assetPath(spare.ID, "/"), map[string]any{"is_main_character": true})
}

// conscriptRoute is the paid route: player 0 conscripts a brand-new main character.
func (h *assetHarness) conscriptRoute() (int, map[string]any) {
	return h.do("POST", 0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/replace-main-character",
		map[string]any{"name": "Heir", "marginalia": []string{"bold"}})
}

// requireNoMainCharacter fails if player 0 holds a live main character in the game.
func (h *assetHarness) requireNoMainCharacter() {
	h.t.Helper()
	owned, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[0].ID)
	require.NoError(h.t, err)
	for _, a := range owned {
		if a.GameID == h.tg.Game.ID && a.IsMainCharacter && !a.IsDestroyed {
			h.t.Fatalf("player 0 has a main character (%s) after a refused choice", a.Name)
		}
	}
}

// ownedAssets counts player 0's live assets in the game. The seeded game gives
// every player more than a main character, so tests compare counts, not totals.
func (h *assetHarness) ownedAssets() int {
	h.t.Helper()
	owned, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[0].ID)
	require.NoError(h.t, err)
	live := 0
	for _, a := range owned {
		if a.GameID == h.tg.Game.ID && !a.IsDestroyed {
			live++
		}
	}
	return live
}

// Mid-resolution, both routes refuse with the line for that state, and nothing
// changes: no peer is promoted and no new peer is conscripted.
func TestMainCharacterChoice_RefusedMidResolution(t *testing.T) {
	t.Run("promote", func(t *testing.T) {
		h := newAssetHarness(t, 2)
		spare := h.loseMainCharacter(true)
		h.resolvePlanOnRow()
		h.requireRowState(model.RowStatePlanResolving, false)

		code, body := h.promoteRoute(spare)
		require.Equalf(t, http.StatusConflict, code, "%v", body)
		require.Equal(t, mainCharacterAfterPlanMessage, body["error"])
		h.requireNoMainCharacter()
	})
	t.Run("conscript", func(t *testing.T) {
		h := newAssetHarness(t, 2)
		h.loseMainCharacter(false)
		before := h.ownedAssets()
		h.resolvePlanOnRow()
		h.requireRowState(model.RowStatePlanResolving, false)

		code, body := h.conscriptRoute()
		require.Equalf(t, http.StatusConflict, code, "%v", body)
		require.Equal(t, mainCharacterAfterPlanMessage, body["error"])
		h.requireNoMainCharacter()
		require.Equal(t, before, h.ownedAssets(), "a refused conscript adds no peer")
	})
}

// At the replacement gate, a player with no main character can choose one by
// either route, whatever it costs (the conscript costs leverage on every asset).
func TestMainCharacterChoice_OpenAtTheGate(t *testing.T) {
	t.Run("promote", func(t *testing.T) {
		h := newAssetHarness(t, 2)
		spare := h.loseMainCharacter(true)
		h.requireRowState(model.RowStateAwaitMainCharacterChoice, false)

		code, body := h.promoteRoute(spare)
		require.Equalf(t, http.StatusOK, code, "%v", body)
		h.requireMainCharacter(spare.ID)
	})
	t.Run("conscript", func(t *testing.T) {
		h := newAssetHarness(t, 2)
		h.loseMainCharacter(false)
		before := h.ownedAssets()
		h.requireRowState(model.RowStateAwaitMainCharacterChoice, false)

		code, body := h.conscriptRoute()
		require.Equalf(t, http.StatusCreated, code, "%v", body)
		require.Equal(t, before+1, h.ownedAssets(), "the conscript adds one peer")
	})
}

// In the Shake-Up no replacement gate runs, so a player left without a main
// character stays without one: both routes refuse with the Shake-Up line.
func TestMainCharacterChoice_RefusedInTheShakeUp(t *testing.T) {
	t.Run("promote", func(t *testing.T) {
		h := newAssetHarness(t, 2)
		spare := h.loseMainCharacter(true)
		h.setPhaseAndRow(model.PhaseShakeUp, 14)
		h.requireRowState(model.RowStatePhaseNotMainEvent, false)

		code, body := h.promoteRoute(spare)
		require.Equalf(t, http.StatusConflict, code, "%v", body)
		require.Equal(t, mainCharacterShakeUpMessage, body["error"])
		h.requireNoMainCharacter()
	})
	t.Run("conscript", func(t *testing.T) {
		h := newAssetHarness(t, 2)
		h.loseMainCharacter(false)
		before := h.ownedAssets()
		h.setPhaseAndRow(model.PhaseShakeUp, 14)
		h.requireRowState(model.RowStatePhaseNotMainEvent, false)

		code, body := h.conscriptRoute()
		require.Equalf(t, http.StatusConflict, code, "%v", body)
		require.Equal(t, mainCharacterShakeUpMessage, body["error"])
		h.requireNoMainCharacter()
		require.Equal(t, before, h.ownedAssets(), "a refused conscript adds no peer")
	})
}

// Another player calling the promote route with the peerless player's peer
// gets the existing ownership refusal, at the gate as anywhere else.
func TestMainCharacterChoice_AnotherPlayersRouteUnchanged(t *testing.T) {
	h := newAssetHarness(t, 2)
	spare := h.loseMainCharacter(true)
	h.requireRowState(model.RowStateAwaitMainCharacterChoice, false)

	code, body := h.do("PUT", 1, assetPath(spare.ID, "/"), map[string]any{"is_main_character": true})
	require.Equalf(t, http.StatusForbidden, code, "%v", body)
	require.Equal(t, "you do not own this asset", body["error"])
	h.requireNoMainCharacter()
}

// Two taps on Conscript at the gate give one new peer: the second finds the
// player has a main character and is refused by the existing guard.
func TestMainCharacterChoice_SecondConscriptAtTheGateRefused(t *testing.T) {
	h := newAssetHarness(t, 2)
	h.loseMainCharacter(false)
	before := h.ownedAssets()

	code, body := h.conscriptRoute()
	require.Equalf(t, http.StatusCreated, code, "%v", body)
	code, body = h.conscriptRoute()
	require.Equalf(t, http.StatusConflict, code, "%v", body)
	require.Equal(t, "you already have a main character", body["error"])
	require.Equal(t, before+1, h.ownedAssets(), "two taps give one peer")
}

// Re-asserting the main character a player already has changes nothing, so it
// stays the old 200 no-op. Only choosing a new main character waits on the gate.
func TestMainCharacterChoice_ReassertingYourOwnIsANoOp(t *testing.T) {
	cases := []struct {
		name  string
		setup func(h *assetHarness)
	}{
		{"a plan resolving", func(h *assetHarness) {
			h.resolvePlanOnRow()
			h.requireRowState(model.RowStatePlanResolving, false)
		}},
		{"the Shake-Up", func(h *assetHarness) {
			h.setPhaseAndRow(model.PhaseShakeUp, 14)
			h.requireRowState(model.RowStatePhaseNotMainEvent, false)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newAssetHarness(t, 2)
			mc, _ := h.mcSwapFixture()
			tc.setup(h)

			code, body := h.do("PUT", 0, assetPath(mc.ID, "/"), map[string]any{"is_main_character": true})
			require.Equalf(t, http.StatusOK, code, "%v", body)
			h.requireMainCharacter(mc.ID)
		})
	}
}

// openWar puts the table on row 2 with a war from row 1 that owes its cost. With
// withSides, player 0 declares it against player 1, so both are payers.
func (h *assetHarness) openWar(withSides bool) dbgen.War {
	h.t.Helper()
	ctx := context.Background()
	require.NoError(h.t, h.q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{
		ID: h.tg.Game.ID, CurrentRow: 2,
	}))
	h.tg.Game.CurrentRow = 2

	origin := createPlanOnRow(h.t, h.q, &h.tg.Game, &h.tg.Players[1],
		model.PlanMakeWar, model.CategoryPower, 1)
	require.NoError(h.t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{
		ID: origin.ID, Status: model.PlanResolved,
	}))
	row1 := int16(1)
	require.NoError(h.t, h.q.SetPlanRowAndOrder(ctx, dbgen.SetPlanRowAndOrderParams{
		ID: origin.ID, RowNumber: &row1, RowOrder: 0,
	}))
	war, err := h.q.CreateWar(ctx, dbgen.CreateWarParams{
		GameID: h.tg.Game.ID, OriginPlanID: origin.ID, StartedAtRow: 1,
	})
	require.NoError(h.t, err)
	if withSides {
		for i, side := range []int16{gamepkg.WarSideDeclarer, gamepkg.WarSideEnemy} {
			require.NoError(h.t, h.q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
				WarID: war.ID, PlayerID: h.tg.Players[i].ID, Side: side, JoinedAtRow: 1,
			}))
		}
	}
	return war
}

// A player with no main character who asks while the row's cost of battle is
// owed, or while a surrender claim is open, hears the battle line. A surrender is
// a form of paying the cost (RULINGS, Make War), so both are the cost-of-battle
// step, and the gate waits behind it.
func TestMainCharacterChoice_RefusedDuringTheCostStep(t *testing.T) {
	cases := []struct {
		name  string
		want  model.RowStateKind
		setup func(h *assetHarness)
	}{
		{"a battle cost owed", model.RowStateAwaitBattleCost, func(h *assetHarness) {
			h.openWar(true)
		}},
		{"a surrender claim open", model.RowStateAwaitSurrenderClaim, func(h *assetHarness) {
			war := h.openWar(false)
			require.NoError(h.t, h.q.CreateSurrenderClaim(context.Background(), dbgen.CreateSurrenderClaimParams{
				WarID: war.ID, SurrenderedID: h.tg.Players[0].ID, ClaimantID: h.tg.Players[1].ID,
			}))
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name+", promote", func(t *testing.T) {
			h := newAssetHarness(t, 2)
			spare := h.loseMainCharacter(true)
			tc.setup(h)
			h.requireRowState(tc.want, false)

			code, body := h.promoteRoute(spare)
			require.Equalf(t, http.StatusConflict, code, "%v", body)
			require.Equal(t, mainCharacterAfterBattleMessage, body["error"])
			h.requireNoMainCharacter()
		})
		t.Run(tc.name+", conscript", func(t *testing.T) {
			h := newAssetHarness(t, 2)
			h.loseMainCharacter(false)
			before := h.ownedAssets()
			tc.setup(h)
			h.requireRowState(tc.want, false)

			code, body := h.conscriptRoute()
			require.Equalf(t, http.StatusConflict, code, "%v", body)
			require.Equal(t, mainCharacterAfterBattleMessage, body["error"])
			h.requireNoMainCharacter()
			require.Equal(t, before, h.ownedAssets(), "a refused conscript adds no peer")
		})
	}
}

// A double tap on the swap's commit button sends the same request twice. The
// retinue's button is disabled while the first is in flight, but a second can
// still arrive (a second tab, a retry), so the route has to cope. It does, by
// the lookup of the old main character excluding the asset being promoted: after
// the first request the old one has lost its flag and the target holds it, so
// the second finds nobody to break and tears nothing. One request, one tear.
func TestMainCharacterSwap_RepeatedRequestTearsOnce(t *testing.T) {
	h := newAssetHarness(t, 2)
	ctx := context.Background()
	mc, spare := h.mcSwapFixture("loyal, for now", "tired")
	body := map[string]any{"is_main_character": true, "tear_position": 2}

	for i := range 2 {
		code, resp := h.do("PUT", 0, assetPath(spare.ID, "/"), body)
		require.Equalf(t, http.StatusOK, code, "request %d: %v", i+1, resp)
	}

	margs, err := h.q.ListMarginaliaByAsset(ctx, mc.ID)
	require.NoError(t, err)
	torn := 0
	for _, m := range margs {
		if m.IsTorn {
			torn++
		}
	}
	require.Equal(t, 1, torn, "the second request must not tear another note")
	h.requireMainCharacter(spare.ID)
}

// systemPostCount counts the game's feed posts carrying the given system code.
func (h *assetHarness) systemPostCount(code string) int {
	h.t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	n := 0
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == code {
			n++
		}
	}
	return n
}

// connectWatcher connects a table client as player idx to the harness's hub.
func (h *assetHarness) connectWatcher(idx int) *wsClient {
	lc := &planLifecycle{t: h.t, manager: h.manager, tg: h.tg, router: h.router, tokens: h.tokens}
	return connectTableWS(h.t, lc, idx)
}

// sendMarker sends the marker event through the harness's hub (see markerEvent).
func (h *assetHarness) sendMarker() {
	h.manager.GetOrCreate(h.tg.Game.ID).SendChat(context.Background(), markerEvent, nil)
}

// A repeat of a swap that already happened (a retry, or a second tab) finds the
// asset already the main character: a 200 that writes nothing and logs nothing.
// The action log keeps the one "main character" line the first request posted.
func TestMainCharacterSwap_RepeatOfCurrentMainCharacterLogsOnce(t *testing.T) {
	h := newAssetHarness(t, 2)
	_, spare := h.mcSwapFixture("loyal, for now", "tired")
	body := map[string]any{"is_main_character": true, "tear_position": 2}

	code, resp := h.do("PUT", 0, assetPath(spare.ID, "/"), body)
	require.Equalf(t, http.StatusOK, code, "first request: %v", resp)
	require.Equal(t, 1, h.systemPostCount("asset.main_character"))

	code, resp = h.do("PUT", 0, assetPath(spare.ID, "/"), body)
	require.Equalf(t, http.StatusOK, code, "repeat request: %v", resp)
	require.Equal(t, 1, h.systemPostCount("asset.main_character"),
		"the repeat must not log the promotion again")
	require.Equal(t, 1, h.systemPostCount("marginalia.torn"),
		"the repeat must not tear or log another note")
	h.requireMainCharacter(spare.ID)
}

// The repeat sends no WebSocket event either: the table already holds the state
// the repeat would have written, so a second tab's board must not move.
func TestMainCharacterSwap_RepeatOfCurrentMainCharacterSendsNothing(t *testing.T) {
	h := newAssetHarness(t, 2)
	_, spare := h.mcSwapFixture("loyal, for now", "tired")
	body := map[string]any{"is_main_character": true, "tear_position": 2}
	code, resp := h.do("PUT", 0, assetPath(spare.ID, "/"), body)
	require.Equalf(t, http.StatusOK, code, "first request: %v", resp)

	watcher := h.connectWatcher(1)
	h.sendMarker()
	watcher.typesUntilMarker(t)

	code, resp = h.do("PUT", 0, assetPath(spare.ID, "/"), body)
	require.Equalf(t, http.StatusOK, code, "repeat request: %v", resp)
	h.sendMarker()
	require.Empty(t, watcher.typesUntilMarker(t), "a repeat announces nothing to the table")
}

// The ownership check still comes first: a player who does not own the asset
// cannot re-assert it as their main character, and the log stays as it was.
func TestMainCharacterSwap_RepeatOfCurrentMainCharacterByNonOwnerRefused(t *testing.T) {
	h := newAssetHarness(t, 2)
	mc, _ := h.mcSwapFixture("loyal")

	code, body := h.do("PUT", 1, assetPath(mc.ID, "/"), map[string]any{"is_main_character": true})
	require.Equalf(t, http.StatusForbidden, code, "%v", body)
	require.Equal(t, "you do not own this asset", body["error"])
	require.Equal(t, 0, h.systemPostCount("asset.main_character"))
	h.requireMainCharacter(mc.ID)
}

// The lost race for a tear: a concurrent request tore the note this one chose
// after this one had read the old main character's marginalia, and (for the last
// intact note) destroyed the asset. Nothing is torn here, so the helper must
// broadcast and post no tear and no destruction for it.
func TestTearOldMainCharacterMarginalia_LostRaceAnnouncesNothing(t *testing.T) {
	cases := []struct {
		name     string
		notes    []string
		pos      int16
		destroys bool
	}{
		{"a note with others left", []string{"loyal", "tired"}, 2, false},
		{"the last intact note", []string{"last word"}, 1, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newAssetHarness(t, 2)
			ctx := context.Background()
			mc, _ := h.mcSwapFixture(tc.notes...)
			owner := h.tg.Players[0]
			oldMargs, err := h.q.ListMarginaliaByAsset(ctx, mc.ID)
			require.NoError(t, err)

			// The concurrent request's writes, made after this one read oldMargs.
			winner := marginaliaByPosition(oldMargs, tc.pos)
			_, err = h.q.TearMarginalia(ctx, dbgen.TearMarginaliaParams{ID: winner.ID, TornByID: &owner.ID})
			require.NoError(t, err)
			if tc.destroys {
				require.NoError(t, h.q.DestroyAsset(ctx, mc.ID))
			}

			watcher := h.connectWatcher(1)
			h.sendMarker()
			watcher.typesUntilMarker(t)

			w := httptest.NewRecorder()
			r := httptest.NewRequest(http.MethodPut, assetPath(mc.ID, "/"), nil)
			decision := gamepkg.MCDecision{NeedsTear: true, TearPosition: tc.pos, DestroysOldMC: tc.destroys}
			require.True(t, tearOldMainCharacterMarginalia(ctx, w, r, h.q, h.manager, &mc, oldMargs, &owner, decision),
				"helper failed: %s", w.Body.String())

			h.sendMarker()
			require.Empty(t, watcher.typesUntilMarker(t), "a tear that did not happen announces nothing")
			require.Equal(t, 0, h.systemPostCount("marginalia.torn"), "no tear post for a tear that did not happen")
			require.Equal(
				t,
				0,
				h.systemPostCount("asset.destroyed"),
				"no destruction post for a destroy that did not happen",
			)
		})
	}
}

// A note torn by a path that doesn't destroy (the dev tear, say) leaves the old
// main character with every note torn and not destroyed. A swap that then tears
// nothing still has to destroy it, and announce that destruction exactly once.
func TestTearOldMainCharacterMarginalia_TornElsewhereStillDestroysOnce(t *testing.T) {
	h := newAssetHarness(t, 2)
	ctx := context.Background()
	mc, _ := h.mcSwapFixture("last word")
	owner := h.tg.Players[0]
	oldMargs, err := h.q.ListMarginaliaByAsset(ctx, mc.ID)
	require.NoError(t, err)

	// The tear that doesn't destroy: no DestroyAsset, no destruction post.
	_, err = h.q.TearMarginalia(ctx, dbgen.TearMarginaliaParams{ID: oldMargs[0].ID, TornByID: &owner.ID})
	require.NoError(t, err)

	watcher := h.connectWatcher(1)
	h.sendMarker()
	watcher.typesUntilMarker(t)

	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodPut, assetPath(mc.ID, "/"), nil)
	decision := gamepkg.MCDecision{NeedsTear: true, TearPosition: 1, DestroysOldMC: true}
	require.True(t, tearOldMainCharacterMarginalia(ctx, w, r, h.q, h.manager, &mc, oldMargs, &owner, decision),
		"helper failed: %s", w.Body.String())

	got, err := h.q.GetAssetByID(ctx, mc.ID)
	require.NoError(t, err)
	require.True(t, got.IsDestroyed, "every note is torn, so the old main character must be destroyed")
	require.Equal(t, 1, h.systemPostCount("asset.destroyed"), "the destruction is announced once")
	require.Equal(t, 0, h.systemPostCount("marginalia.torn"), "no tear is announced for a tear that happened elsewhere")

	h.sendMarker()
	destroyedFrames := 0
	for _, typ := range watcher.typesUntilMarker(t) {
		if typ == model.EventAssetDestroyed {
			destroyedFrames++
		}
	}
	require.Equal(t, 1, destroyedFrames, "the destruction is broadcast once")
}
