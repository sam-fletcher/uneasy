//go:build integration

package handler

// broadcast_after_commit_integration_test.go — a transaction's events go out after its
// commit (tx.go). Each route below runs its effects (a tear, a destruction, a secret
// grant, a transfer, a new asset, a log post) inside one transaction. Forced to fail
// after every effect has run, it must announce nothing and leave the board as it was;
// run for real, it must announce each event exactly once, in the order it always did.
//
// The orders in `want` were recorded from main before the change (BROADCAST_BASELINE=1
// prints them instead of checking), so a reordering is a failure here, not a surprise
// in a client.

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

var errForcedRollback = errors.New("forced rollback after the route's effects")

// eventTypes is the event type of each frame, minus the hub's own heartbeat and
// presence frames.
func eventTypes(t *testing.T, frames []string) []string {
	t.Helper()
	var out []string
	for _, f := range frames {
		var msg struct {
			Type string `json:"type"`
		}
		require.NoError(t, json.Unmarshal([]byte(f), &msg))
		if msg.Type == model.EventHeartbeat || strings.HasPrefix(msg.Type, "presence") {
			continue
		}
		out = append(out, msg.Type)
	}
	return out
}

// heldRoute is one request whose transaction runs effects, and how to tell that a
// rolled-back attempt left the board alone.
type heldRoute struct {
	idx       int
	path      string
	body      any
	okCode    int
	unchanged func(t *testing.T)
	// changed, run after the real request, finds the route's writes where unchanged looks
	// for them: without it, an unchanged that reads the wrong place passes on anything.
	changed func(t *testing.T)
	// plan: the route is a plan route, so the plan-change announcer follows it.
	plan bool
	// movedPlans is how many plans besides its own the request notes as changed:
	// those a Make Demands moves down its row (announceMovedDown).
	movedPlans int
}

type heldRouteCase struct {
	name    string
	players int
	setup   func(t *testing.T, h *planLifecycle) heldRoute
	want    []string
}

// The table's routes are served through the deployed route table, so a plan route's
// request ends with the plan-change announcer (plan_announce.go): "plan N changed" for each
// plan it noted, with that row as now stored, then the row state if the handler did not send
// it. Those frames belong to the announcer, not to the route's effects, and they come last,
// after the handler has returned.
//
// On a commit, plan.updated is set aside and every other frame is compared with `want`
// (the handler's own row_state.changed included). On a rollback nothing the route's effects
// made may have gone out, so the frames must be none at all or exactly the announcer's own,
// in its order: a row_state.changed on its own, or ahead of plan.updated, is the handler
// sending it through the outer Manager and fails.
func withoutPlanUpdated(got []string) []string {
	return slices.DeleteFunc(slices.Clone(got), func(e string) bool { return e == model.EventPlanUpdated })
}

// announcerAfterRollback is the whole of what a rolled-back plan request may send. A plan
// is noted inside the transaction, so a rolled-back request still sends it, as it stands.
func announcerAfterRollback(movedPlans int) []string {
	return append(slices.Repeat([]string{model.EventPlanUpdated}, 1+movedPlans), model.EventRowStateChanged)
}

// handlerSitesOnStack is the "file:function" of every handler-package function on the
// calling goroutine's stack, in the form held_routes_guard_test.go keys its sites by
// (the top-level function, whatever closure inside it is running).
func handlerSitesOnStack() map[string]bool {
	pcs := make([]uintptr, 96)
	frames := runtime.CallersFrames(pcs[:runtime.Callers(2, pcs)])
	sites := map[string]bool{}
	for {
		f, more := frames.Next()
		if top, ok := strings.CutPrefix(f.Function, "uneasy/handler."); ok {
			if strings.HasPrefix(top, "(") { // a method: (*T).Name
				top = top[strings.Index(top, ")")+2:]
			}
			top = strings.ReplaceAll(top, "[...]", "") // a generic function's type arguments
			sites[filepath.Base(f.File)+":"+strings.SplitN(top, ".", 2)[0]] = true
		}
		if !more {
			return sites
		}
	}
}

func runHeldRouteCase(t *testing.T, c heldRouteCase) {
	var claimed []string // the held-transaction sites this case says it drives
	for site, names := range heldSiteCovered {
		if slices.Contains(names, c.name) {
			claimed = append(claimed, site)
		}
	}
	require.NotEmptyf(t, claimed, "case %q drives no site in heldSiteCovered (held_routes_guard_test.go): "+
		"name the transaction it forces to roll back there", c.name)

	h := newPlanLifecycle(t, c.players)
	r := c.setup(t, h)
	// A route missing from the harness answers 404, which reads as a rollback that never
	// happened. Say so first.
	requireMounted(t, h.router, http.MethodPost, r.path)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
	since := func(mark int) []string { return eventTypes(t, frames())[mark:] }

	baseline := os.Getenv("BROADCAST_BASELINE") != ""
	if !baseline {
		mark := len(eventTypes(t, frames()))
		var hits atomic.Int32
		var reached map[string]bool
		fail := func() error {
			hits.Add(1)
			reached = handlerSitesOnStack()
			return errForcedRollback
		}
		failTxAfterCallback.Store(&fail)
		code, body := h.post(r.idx, r.path, r.body)
		failTxAfterCallback.Store(nil)
		require.NotEqualf(t, r.okCode, code, "the forced rollback must fail the request: %v", body)
		require.Equal(t, int32(1), hits.Load(),
			"the request must fail at the forced rollback, after its one transaction's effects, and nowhere else")
		for _, site := range claimed {
			require.Truef(t, reached[site], "the forced rollback did not pass through %s, which heldSiteCovered says "+
				"this case drives: the case no longer exercises that transaction", site)
		}
		announced := since(mark)
		if r.plan && slices.Equal(announced, announcerAfterRollback(r.movedPlans)) {
			announced = nil // only the announcer's own frames, sent after the handler returned
		}
		require.Empty(t, announced, "a rolled-back request announced its effects")
		r.unchanged(t)
	}

	mark := len(eventTypes(t, frames()))
	code, body := h.post(r.idx, r.path, r.body)
	require.Equalf(t, r.okCode, code, "the real request: %v", body)
	got := since(mark)
	if r.changed != nil {
		r.changed(t)
	}
	if baseline {
		t.Logf("BASELINE %s: %q", c.name, got)
		return
	}
	if r.plan {
		got = withoutPlanUpdated(got)
	}
	require.Equal(t, c.want, got, "each event once, in the order it was always sent")
}

func prologueChoosePath(h *planLifecycle) string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/prologue/choose"
}

func TestHeldRoutes_RollbackSendsNothingAndCommitSendsInOrder(t *testing.T) {
	ctx := context.Background()
	marginaliaTorn := func(t *testing.T, h *planLifecycle, id int64) bool {
		m, err := h.q.GetMarginaliaByID(ctx, id)
		require.NoError(t, err)
		return m.IsTorn
	}
	cases := []heldRouteCase{
		{
			// The last difficulty vote: the vote, the ballot, the stage and the result line.
			name: "difficulty vote (the last one)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				_, prepIdx, roll := spResolving(t, h)
				h.post(prepIdx, rollPath(roll.ID, "call-vote"), nil)
				vote := rollPath(roll.ID, "vote")
				for seat := range 2 {
					h.post(seat, vote, map[string]any{"vote": 1})
				}
				return heldRoute{
					idx: 2, path: vote, body: map[string]any{"vote": 1}, okCode: http.StatusOK,
					unchanged: func(t *testing.T) {
						got, err := h.q.GetDiceRollByID(ctx, roll.ID)
						require.NoError(t, err)
						require.Equal(t, stageVoting, got.Stage, "the roll is still at its vote")
						require.Equal(
							t,
							2,
							h.count(`SELECT count(*) FROM difficulty_votes WHERE roll_id = $1`, roll.ID),
						)
						require.Empty(t, h.logBodies("roll.vote_resolved"))
					},
				}
			},
		},
		{
			// The Make War join: a break that destroys the joiner's only note on an asset
			// whose secret the tear reveals, so the tear, the grant and the destruction
			// are all inside the transaction.
			name: "make_war join-war", players: 5,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
				outIdx := (prepIdx + 2) % len(h.tg.Players)
				asset, marg := h.seedPeerWithMarginalia(outIdx, "Keeper of secrets")
				h.seedSecret(asset, enemyIdx, "The vault is empty.")
				h.jumpToRow(warRow + 1)
				war, err := h.q.GetWarByOriginPlan(ctx, planID)
				require.NoError(t, err)
				return heldRoute{
					plan: true,
					idx:  outIdx, path: warRoute(planID, "join-war"), okCode: http.StatusOK,
					body: joinBody(game.WarSideDeclarer, breakPay(h.tg.Players[enemyIdx].ID, marg)),
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, marg), "the rolled-back tear stands")
						_, err := h.q.GetWarParticipant(ctx, dbgen.GetWarParticipantParams{
							WarID: war.ID, PlayerID: h.tg.Players[outIdx].ID,
						})
						require.Error(t, err, "the rolled-back joiner is in the war")
					},
				}
			},
		},
		{
			name: "make_war pay-battle-cost", players: 5,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
				_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
				h.jumpToRow(warRow + 1)
				return heldRoute{
					plan: true,
					idx:  prepIdx, path: warRoute(planID, "pay-battle-cost"), okCode: http.StatusOK,
					body: map[string]any{
						"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset", "marginalia_id": marg,
					},
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, marg), "the rolled-back payment's tear stands")
					},
				}
			},
		},
		{
			// The second Things We Share pick applies both: a break that destroys the
			// partner's meeting peer, and a gift taken from the preparer.
			name: "clandestinely_liaise share-choice", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				m := clDriveToThingsWeShare(t, h)
				gift, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
					GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
					CreatorID: h.tg.Players[0].ID, AssetType: model.AssetArtifact, Name: "preparer's trinket",
				})
				require.NoError(t, err)
				path := clPath(m.plan.ID, "share-choice")
				code, body := h.post(0, path, map[string]any{
					"choice": "break_peer", "target_asset_id": m.partnerPeerID, "target_marginalia_id": m.partnerMargID,
				})
				require.Equalf(t, http.StatusOK, code, "first pick: %v", body)
				return heldRoute{
					plan: true,
					idx:  1, path: path, okCode: http.StatusOK,
					body: map[string]any{"choice": "take_gift", "target_asset_id": gift.ID},
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, m.partnerMargID), "the rolled-back break stands")
						g, err := h.q.GetAssetByID(ctx, gift.ID)
						require.NoError(t, err)
						require.Equal(t, h.tg.Players[0].ID, g.OwnerID, "the rolled-back gift moved")
					},
				}
			},
		},
		{
			// The second face finishes the liaison: the reveal completes, a follow-up
			// meeting is scheduled, the plan resolves.
			name: "clandestinely_liaise redelay-reveal", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				m, _ := clDriveToRedelay(t, h)
				path := clPath(m.plan.ID, "redelay-reveal")
				code, body := h.post(0, path, map[string]any{"face": 2})
				require.Equalf(t, http.StatusOK, code, "first face: %v", body)
				return heldRoute{
					plan: true,
					idx:  1, path: path, okCode: http.StatusOK, body: map[string]any{"face": 1},
					unchanged: func(t *testing.T) {
						p, err := h.q.GetPlanByID(ctx, m.plan.ID)
						require.NoError(t, err)
						require.Equal(t, model.PlanResolving, p.Status, "the rolled-back liaison resolved")
					},
				}
			},
		},
		{
			// The last face of a delay reveal (the generic reveal route): the reveal
			// closes in the transaction, and the plan is placed after it.
			name: "reveals submit (delay face)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's confidant")
				partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's confidant")
				partnerID := h.tg.Players[1].ID
				notes := "a meeting under the bridge"
				plan := h.prepare(PreparePlanRequest{
					PlanType: model.PlanClandestinelyLiaise, TargetPlayerID: &partnerID,
					PreparerPeerID: &preparerPeer, PartnerPeerID: &partnerPeer, PreparationNotes: &notes,
				})
				rd := loadResolutionData(plan.ResolutionData)
				ld := rd.EnsureLiaise()
				require.NotNil(t, ld.DelayRevealID)
				revealID := *ld.DelayRevealID
				clSubmitReveal(t, h, revealID, 0, 2)
				return heldRoute{
					plan: true,
					idx:  1, path: "/api/reveals/" + strconv.FormatInt(revealID, 10) + "/submit",
					okCode: http.StatusOK, body: map[string]any{"face": 2},
					unchanged: func(t *testing.T) {
						rev, err := h.q.GetSimultaneousReveal(ctx, revealID)
						require.NoError(t, err)
						require.False(t, rev.IsComplete, "the rolled-back reveal closed")
					},
				}
			},
		},
		{
			// broken_journey brings the peer in (asset.created and its post) and tears
			// the journey's mark, all in the transaction.
			name: "make_introductions introductions-mar broken_journey", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, preparerIdx, drafts := miToMar(t, h, 1)
				return heldRoute{
					plan: true,
					idx:  preparerIdx, path: clPath(planID, "introductions-mar"), okCode: http.StatusOK,
					body: map[string]any{
						"draft_id": drafts[0].ID, "outcome": "broken_journey",
						"text": "a weary traveller", "journey_text": "limped in, half-starved",
					},
					unchanged: func(t *testing.T) {
						require.Nil(t, miAssetNamed(t, h, drafts[0].Name), "the rolled-back peer arrived")
					},
				}
			},
		},
		{
			// A Make Demands winner wraps a Chronicle scene in the preparer's place: the close (its
			// result, plan.resolved and its line) and the wrap line are one transaction.
			name: "chronicle_histories complete (a stand-in wraps the scene)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, _, wrapperIdx := chReadyToWrap(t, h, true)
				return heldRoute{
					plan: true,
					idx:  wrapperIdx, path: clPath(planID, "complete"), okCode: http.StatusOK,
					unchanged: func(t *testing.T) {
						require.Equal(t, model.PlanResolving, mustGetPlan(t, h, planID).Status,
							"the rolled-back close stands")
					},
				}
			},
		},
		{
			name: "make_introductions introductions-arrival", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				preparerIdx := h.focusPlayerIdx()
				notes := "introductions"
				plan := h.prepare(PreparePlanRequest{
					PlanType: model.PlanMakeIntroductions, PeerCount: 1, PreparationNotes: &notes,
				})
				require.NotNil(t, plan.RowNumber)
				h.jumpToRow(*plan.RowNumber)
				require.Nil(t, h.resolve(plan.ID))
				code, body := h.post(preparerIdx, clPath(plan.ID, "finalize-peers"), miNames("Nameless Hopeful"))
				require.Equalf(t, http.StatusCreated, code, "finalize-peers: %v", body)
				rollMap, _ := body["roll"].(map[string]any)
				require.NotNil(t, rollMap)
				h.forceRoll(int64(rollMap["id"].(float64)), "make", 0)
				drafts := miDraftsOf(t, h, plan.ID)
				return heldRoute{
					plan:   true,
					idx:    preparerIdx,
					path:   clPath(plan.ID, "introductions-arrival"),
					okCode: http.StatusCreated,
					body: map[string]any{
						"draft_id":   drafts[0].ID,
						"name":       drafts[0].Name,
						"marginalia": "at last, described",
					},
					unchanged: func(t *testing.T) {
						require.Nil(t, miAssetNamed(t, h, "Nameless Hopeful"), "the rolled-back peer arrived")
					},
				}
			},
		},
		{
			name: "late-arrivals arrive", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				h.jumpToRow(6)
				a := seedArrival(t, h, 1, 6, "Sir Oswin")
				return heldRoute{
					idx: 1, path: arrivePath(a.ID), okCode: http.StatusCreated, body: lateArrivalBody(),
					unchanged: func(t *testing.T) {
						require.Nil(t, miAssetNamed(t, h, "Sir Oswin"), "the rolled-back newcomer arrived")
						h.requireWaitsOn(a)
					},
				}
			},
		},
		{
			name: "make_introductions introductions-marginalia", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, preparerIdx, drafts := miToMar(t, h, 1)
				otherIdx := (preparerIdx + 1) % len(h.tg.Players)
				code, body := h.post(preparerIdx, clPath(planID, "introductions-mar"), map[string]any{
					"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[otherIdx].ID,
				})
				require.Equalf(t, http.StatusOK, code, "other_retinue: %v", body)
				return heldRoute{
					plan: true,
					idx:  otherIdx, path: clPath(planID, "introductions-marginalia"), okCode: http.StatusOK,
					body: map[string]any{"draft_id": drafts[0].ID, "text": "a useful ally"},
					unchanged: func(t *testing.T) {
						require.Nil(t, miAssetNamed(t, h, drafts[0].Name), "the rolled-back peer arrived")
					},
				}
			},
		},
		{
			// A Prologue claim that takes a card made in the round before and makes the
			// other: the claim's rows, the take, the log lines and the round marker are all
			// inside the transaction, and none may be announced if it rolls back.
			name: "prologue choose (a take)", players: 2,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
					ID: h.tg.Game.ID, Phase: model.PhasePrologue,
				}))
				a, b, apart := sharedCard(t)
				// Round 1: alice makes both of a's cards, bob claims a tile apart from them.
				code, body := h.post(0, prologueChoosePath(h), hailingClaimBody(a, makes()...))
				require.Equalf(t, http.StatusOK, code, "the first claim: %v", body)
				code, body = h.post(1, prologueChoosePath(h), hailingClaimBody(apart, makes()...))
				require.Equalf(t, http.StatusOK, code, "the second claim: %v", body)
				// Round 2: bob's claim of b takes the card it shares with a, which was made in
				// round 1, and makes b's other card. The order is b's card order.
				shown := make([]game.SlotOutcome, len(b.Cards))
				for i, c := range b.Cards {
					shown[i] = game.SlotMake
					if slices.Contains(a.Cards[:], c) {
						shown[i] = game.SlotTake
					}
				}
				return heldRoute{
					idx: 1, path: prologueChoosePath(h), okCode: http.StatusOK, body: hailingClaimBody(b, shown...),
					unchanged: func(t *testing.T) {
						claims, err := h.q.ListPrologueChoiceClaimsByGame(ctx, h.tg.Game.ID)
						require.NoError(t, err)
						require.Len(t, claims, 2, "the rolled-back claim was recorded")
					},
				}
			},
		},
		{
			// A Prologue claim that keeps ANY: bob's picker shows alice's card from this
			// round as ANY, so the claim makes the tile's other card, keeps the ANY, and
			// writes its line after the make. The ANY row and line are inside the
			// transaction too.
			name: "prologue choose (a make and ANY)", players: 2,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
					ID: h.tg.Game.ID, Phase: model.PhasePrologue,
				}))
				a, b, _ := sharedCard(t)
				code, body := h.post(0, prologueChoosePath(h), hailingClaimBody(a, makes()...))
				require.Equalf(t, http.StatusOK, code, "the first claim: %v", body)
				shown := make([]game.SlotOutcome, len(b.Cards))
				for i, c := range b.Cards {
					shown[i] = game.SlotMake
					if slices.Contains(a.Cards[:], c) {
						shown[i] = game.SlotAny
					}
				}
				return heldRoute{
					idx: 1, path: prologueChoosePath(h), okCode: http.StatusOK, body: hailingClaimBody(b, shown...),
					unchanged: func(t *testing.T) {
						claims, err := h.q.ListPrologueChoiceClaimsByGame(ctx, h.tg.Game.ID)
						require.NoError(t, err)
						require.Len(t, claims, 1, "the rolled-back claim was recorded")
						anys, err := h.q.ListPrologueSlotAnysByGame(ctx, h.tg.Game.ID)
						require.NoError(t, err)
						require.Empty(t, anys, "the rolled-back claim kept ANY")
					},
				}
			},
		},
		{
			// The claim that ends the last round also enters the ranking (it detaches the
			// card links and sets the step) inside its transaction.
			name: "prologue choose (the last claim enters ranking)", players: 2,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
					ID: h.tg.Game.ID, Phase: model.PhasePrologue,
				}))
				tiles := hailingTiles()
				for i, player := range []int{0, 1, 0, 1} {
					_, err := h.q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
						GameID: h.tg.Game.ID, PlayerID: h.tg.Players[player].ID, TurnNumber: int16(i/2 + 1),
						SheetType: game.PrologueSheetHailingFrom, TileID: tiles[i].ID,
					})
					require.NoError(t, err)
				}
				code, body := h.post(0, prologueChoosePath(h), hailingClaimBody(tiles[4], makes()...))
				require.Equalf(t, http.StatusOK, code, "the first claim of round 3: %v", body)
				return heldRoute{
					idx:    1,
					path:   prologueChoosePath(h),
					okCode: http.StatusOK,
					body:   hailingClaimBody(tiles[5], makes()...),
					unchanged: func(t *testing.T) {
						g, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
						require.NoError(t, err)
						require.Nil(t, g.PrologueRankingStep, "the rolled-back claim entered the ranking")
						claims, err := h.q.ListPrologueChoiceClaimsByGame(ctx, h.tg.Game.ID)
						require.NoError(t, err)
						require.Len(t, claims, 5, "the rolled-back claim was recorded")
					},
				}
			},
		},
		{
			// A player adding a note to a card asset while the claims are open: the one
			// marginalia add that runs in a transaction (after the game lock, so its count
			// and its cap are read under it). Its event, its chat line and its news go
			// through the transaction's manager; none may go out if it rolls back.
			name: "add marginalia (a card asset in the prologue)", players: 2,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
					ID: h.tg.Game.ID, Phase: model.PhasePrologue,
				}))
				a, _, _ := sharedCard(t)
				code, body := h.post(0, prologueChoosePath(h), hailingClaimBody(a, makes()...))
				require.Equalf(t, http.StatusOK, code, "the claim: %v", body)
				assets, err := h.q.ListAssetsByGame(ctx, h.tg.Game.ID)
				require.NoError(t, err)
				var card dbgen.Asset
				for _, as := range assets {
					if as.LinkedCardSuit != nil {
						card = as
						break
					}
				}
				require.NotZero(t, card.ID, "the claim made a card asset")
				notes := func(t *testing.T) int {
					m, err := h.q.ListMarginaliaByAsset(ctx, card.ID)
					require.NoError(t, err)
					return len(m)
				}
				before := notes(t)
				return heldRoute{
					idx: 0, path: "/api/assets/" + strconv.FormatInt(card.ID, 10) + "/marginalia",
					okCode: http.StatusCreated, body: map[string]any{"text": "A note of my own"},
					unchanged: func(t *testing.T) {
						require.Equal(t, before, notes(t), "the rolled-back note was written")
					},
				}
			},
		},
		{
			// The pre-roll: the post, the roll, what was learned and the closed step
			// are one transaction.
			name: "seek_answers seek-cast-roll", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, prepIdx := saOpenPreRoll(t, h)
				return heldRoute{
					idx: prepIdx, path: saPath(plan.ID, "seek-cast-roll"), okCode: http.StatusOK, plan: true,
					body:      saCast(),
					unchanged: func(t *testing.T) { saRequireNothingLearned(t, h, plan.ID) },
				}
			},
		},
		{
			// A declared truth: the truth row, the writer's marker and the plan's done
			// count are one transaction, and the truth's log line and event follow it.
			name: "seek_answers declare-truth", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
				h.makeChoice(plan.ID, "make", []string{"declare_truth"})
				return heldRoute{
					idx: prepIdx, path: saPath(plan.ID, "declare-truth"), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"text": "The crown is bankrupt."},
					unchanged: func(t *testing.T) { saRequireNoTruth(t, h, plan.ID) },
				}
			},
		},
		{
			name: "seek_answers ask-question", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
				h.makeChoice(plan.ID, "make", []string{"ask_question"})
				targetID := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID
				return heldRoute{
					idx: prepIdx, path: saPath(plan.ID, "ask-question"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"target_id": targetID, "question": "Who paid the garrison?"},
					unchanged: func(t *testing.T) {
						rd := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData)
						require.Nil(t, rd.SeekAnswers.PendingQuestion, "the rolled-back question was saved")
					},
				}
			},
		},
		{
			name: "seek_answers answer-question", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, targetIdx := saAskedQuestion(t, h)
				return heldRoute{
					idx: targetIdx, path: saPath(plan.ID, "answer-question"), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"answer": "Nobody."},
					unchanged: func(t *testing.T) { saRequireNoTruth(t, h, plan.ID) },
				}
			},
		},
		{
			name: "seek_answers veto-question", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, targetIdx := saAskedQuestion(t, h)
				return heldRoute{
					idx: targetIdx, path: saPath(plan.ID, "veto-question"), okCode: http.StatusOK, plan: true,
					unchanged: func(t *testing.T) {
						rd := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData)
						require.NotNil(t, rd.SeekAnswers.PendingQuestion, "the rolled-back veto cleared the question")
					},
				}
			},
		},
		{
			// A tear of another player's resource: the tear, its lines and the pick's
			// done count are one transaction, under the plan's lock.
			name: "seek_answers break-resource", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, res, margs := saMakeWithPicks(t, h, "break_resource", "reveal_secret")
				return heldRoute{
					idx: prepIdx, path: saPath(planID, "break-resource"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"asset_id": res[0], "marginalia_id": margs[0][0]},
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, margs[0][0]), "the rolled-back tear happened")
						sa := h.resolutionData(planID).SeekAnswers
						require.Zero(t, sa.BreakResourceDone, "the rolled-back break was counted")
					},
				}
			},
		},
		{
			name: "seek_answers reveal-secret", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, res, _ := saMakeWithPicks(t, h, "reveal_secret", "break_resource")
				return heldRoute{
					idx: prepIdx, path: saPath(planID, "reveal-secret"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"asset_id": res[0]},
					unchanged: func(t *testing.T) {
						sa := h.resolutionData(planID).SeekAnswers
						require.Zero(t, sa.RevealSecretDone, "the rolled-back reveal was counted")
						require.Empty(t, sa.RevealedAssetIDs, "the rolled-back reveal was recorded")
					},
				}
			},
		},
		{
			name: "seek_answers forfeit-step", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
				saDestroyAllResources(t, h)
				h.makeChoice(plan.ID, "make", []string{"break_resource", "reveal_secret"})
				return heldRoute{
					idx: prepIdx, path: saPath(plan.ID, "seek-forfeit-step"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"step": "break_resource"},
					unchanged: func(t *testing.T) {
						sa := h.resolutionData(plan.ID).SeekAnswers
						require.Zero(t, sa.BreakResourceDone, "the rolled-back forfeit was counted")
					},
				}
			},
		},
		{
			name: "spread_rumors break-target", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, actorIdx, margs, _ := srMarWithBothSteps(t, h)
				return heldRoute{
					idx: actorIdx, path: srPath(planID, "break-target"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"marginalia_id": margs[0]},
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, margs[0]), "the rolled-back tear happened")
						require.Zero(t, h.resolutionData(planID).SpreadRumors.BreakTargetDone,
							"the rolled-back break was counted")
					},
				}
			},
		},
		{
			name: "spread_rumors sr-counter-rumor", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, _, actorIdx, _, _ := srMar(t, h)
				return heldRoute{
					idx: actorIdx, path: srPath(plan.ID, "sr-counter-rumor"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"text": "Another tale."},
					unchanged: func(t *testing.T) {
						require.Empty(t, h.resolutionData(plan.ID).SpreadRumors.CounterRumorText,
							"the rolled-back counter-rumor was recorded")
					},
				}
			},
		},
		{
			name: "spread_propaganda give-peer", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prep := spMarWith(t, h, spOptGivePeer)
				peer := h.seedPeer(prep, "Ann")
				return heldRoute{
					idx: prep, path: srPath(planID, "give-peer"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"peer_asset_id": peer, "to_player_id": h.tg.Players[(prep+1)%3].ID},
					unchanged: func(t *testing.T) {
						require.Equal(t, h.tg.Players[prep].ID, ownerOfAsset(t, h, peer), "the peer left")
						require.Zero(t, h.resolutionData(planID).SpreadPropaganda.GivePeerDone)
					},
				}
			},
		},
		{
			name: "spread_propaganda break-self", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prep := spMarWith(t, h, spOptBreakSelf)
				asset, m1, _ := twoNotes(t, h, prep)
				return heldRoute{
					idx: prep, path: srPath(planID, "break-self"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"asset_id": asset, "marginalia_id": m1},
					unchanged: func(t *testing.T) {
						require.Zero(t, tornNotes(h, asset), "the rolled-back break tore a note")
						require.Zero(t, h.resolutionData(planID).SpreadPropaganda.BreakSelfDone)
					},
				}
			},
		},
		{
			name: "spread_propaganda create-artifact", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prep := spMade(t, h)
				return heldRoute{
					idx: prep, path: srPath(planID, "create-artifact"), okCode: http.StatusOK, plan: true,
					body: map[string]any{
						"narration": "Everything changes.", "name": "A statue", "marginalia": []string{"tall"},
					},
					unchanged: func(t *testing.T) {
						require.Nil(t, h.resolutionData(planID).SpreadPropaganda.ArtifactID)
						require.Zero(t, h.count(`SELECT count(*) FROM assets WHERE game_id = $1 AND name = 'A statue'`,
							h.tg.Game.ID), "the rolled-back artifact was made")
						require.Empty(t, saTruths(t, h), "the rolled-back step left a truth")
					},
				}
			},
		},
		{
			name: "spread_propaganda sp-forfeit-step", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prep := spMarWith(t, h, spOptGivePeer)
				return heldRoute{
					idx: prep, path: srPath(planID, "sp-forfeit-step"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"step": spOptGivePeer},
					unchanged: func(t *testing.T) {
						require.Zero(t, h.resolutionData(planID).SpreadPropaganda.GivePeerDone)
					},
				}
			},
		},
		{
			name: "spread_propaganda sp-decline-counter", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				_, child, idx := spCounterPropToPreRoll(t, h)
				return heldRoute{
					idx: idx, path: srPath(child.ID, "sp-decline-counter"), okCode: http.StatusOK, plan: true,
					unchanged: func(t *testing.T) {
						require.Equal(t, model.PlanResolving, mustGetPlan(t, h, child.ID).Status)
						require.False(t, h.resolutionData(child.ID).SpreadPropaganda.CounterDeclined)
					},
				}
			},
		},
		{
			name: "spread_rumors forfeit-step", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, actorIdx, _ := srMarWithSkippableBreak(t, h)
				return heldRoute{
					idx: actorIdx, path: srPath(planID, "sr-forfeit-step"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"step": "break_target"},
					unchanged: func(t *testing.T) {
						require.Equal(t, 1, h.resolutionData(planID).SpreadRumors.BreakTargetDone,
							"the rolled-back forfeit was counted")
					},
				}
			},
		},
		{
			name: "spread_rumors hide-source", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, actorIdx, _, shelter := srMarWithBothSteps(t, h)
				return heldRoute{
					idx: actorIdx, path: srPath(planID, "hide-source"), okCode: http.StatusOK, plan: true,
					body: map[string]any{"secret_asset_id": shelter},
					unchanged: func(t *testing.T) {
						sr := h.resolutionData(planID).SpreadRumors
						require.Zero(t, sr.HideSourceDone, "the rolled-back hide was counted")
						require.Zero(t, h.count(`SELECT count(*) FROM secrets WHERE asset_id = $1`, shelter),
							"the rolled-back hide stored a secret")
					},
				}
			},
		},
		{
			// make-choice runs the plan's effects and saves the choice in the plan's one
			// transaction (updatePlanLocked): Exchange Courtiers' forfeit takes the preparer's
			// requested peer for the target (the target's own peer stays put), then the plan
			// closes after the commit.
			name: "make-choice (exchange_courtiers forfeit)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, _, targetIdx, targetPeer, requestedPeer := ecToMarWithRequest(t, h)
				owners := func() [2]int64 {
					var out [2]int64
					for i, id := range []int64{targetPeer, requestedPeer} {
						a, err := h.q.GetAssetByID(ctx, id)
						require.NoError(t, err)
						out[i] = a.OwnerID
					}
					return out
				}
				before := owners()
				return heldRoute{
					plan: true,
					idx:  targetIdx, path: "/api/plans/" + itoa(plan.ID) + "/make-choice", okCode: http.StatusOK,
					body: map[string]any{"result": "mar", "choices": []string{"forfeit"}},
					unchanged: func(t *testing.T) {
						require.Equal(
							t,
							model.PlanResolving,
							mustGetPlan(t, h, plan.ID).Status,
							"the rolled-back choice closed the plan",
						)
						rd := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData)
						require.False(t, rd.ChoicesCommitted(), "the rolled-back choice was saved")
						require.Equal(t, before, owners(), "the rolled-back forfeit moved a peer")
					},
				}
			},
		},
		{
			name: "exchange_courtiers fair-trade offer", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				tb := ecFairTradeOpen(t, h)
				return heldRoute{
					plan: true,
					idx:  tb.target, path: planPath(tb.plan.ID, "fair-trade"), okCode: http.StatusOK,
					body: offerBody(tb.requestedPeer),
					unchanged: func(t *testing.T) {
						ec := h.resolutionData(tb.plan.ID).ExchangeCourtiers
						require.True(t, ec == nil || ec.FairTradeAssetID == nil, "the rolled-back offer was saved")
					},
				}
			},
		},
		{
			name: "exchange_courtiers fair-trade accept", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				tb := ecFairTradeOffered(t, h)
				return heldRoute{
					plan: true,
					idx:  tb.prep, path: planPath(tb.plan.ID, "fair-trade"), okCode: http.StatusOK,
					body: acceptBody(),
					unchanged: func(t *testing.T) {
						require.Equal(t, model.PlanResolving, mustGetPlan(t, h, tb.plan.ID).Status)
						require.Equal(t, h.tg.Players[tb.target].ID, ownerOf(t, h, tb.targetPeer),
							"the rolled-back swap moved a peer")
						require.Equal(t, h.tg.Players[tb.prep].ID, ownerOf(t, h, tb.requestedPeer))
					},
				}
			},
		},
		{
			name: "exchange_courtiers messy-break", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				tb, margs := ecMessyOwed(t, h)
				return heldRoute{
					plan: true,
					idx:  tb.target, path: planPath(tb.plan.ID, "messy-break"), okCode: http.StatusOK,
					body: map[string]any{"marginalia_id": margs[0]},
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, margs[0]), "the rolled-back tear stands")
						require.Equal(t, model.PlanResolving, mustGetPlan(t, h, tb.plan.ID).Status)
					},
				}
			},
		},
		{
			name: "exchange_courtiers riposte-break", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				tb, margs := ecRiposteOwed(t, h)
				return heldRoute{
					plan: true,
					idx:  tb.prep, path: planPath(tb.plan.ID, "riposte-break"), okCode: http.StatusOK,
					body: map[string]any{"marginalia_id": margs[0]},
					unchanged: func(t *testing.T) {
						require.False(t, marginaliaTorn(t, h, margs[0]), "the rolled-back tear stands")
						require.Equal(t, h.tg.Players[tb.prep].ID, ownerOf(t, h, tb.requestedPeer))
					},
				}
			},
		},
		{
			name: "exchange_courtiers riposte-break (surrender)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				tb, _ := ecRiposteOwed(t, h)
				return heldRoute{
					plan: true,
					idx:  tb.prep, path: planPath(tb.plan.ID, "riposte-break"), okCode: http.StatusOK,
					body: map[string]any{"action": "skip"},
					unchanged: func(t *testing.T) {
						require.Equal(t, h.tg.Players[tb.prep].ID, ownerOf(t, h, tb.requestedPeer),
							"the rolled-back surrender moved the peer")
					},
				}
			},
		},
		{
			name: "chronicle_histories make-step", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, prep, _ := chPrepareToRoll(t, h, "make", 2)
				return heldRoute{
					plan: true,
					idx:  prep, path: planPath(plan.ID, "make-step"), okCode: http.StatusOK,
					body: map[string]any{"option": "echo_present", "step": 0},
					unchanged: func(t *testing.T) {
						ch := h.resolutionData(plan.ID).ChronicleHistories
						require.True(t, ch == nil || ch.MakeChoicesDone == 0, "the rolled-back pick was counted")
					},
				}
			},
		},
		{
			// The consented take: the choice, the rumor, the transfer and the lines in one
			// transaction (srCommitTakeConsent), the victim's consent line ahead of the take.
			name: "spread_rumors respond-take-consent", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, _, victimIdx, loot := srTakeRequest(t, h)
				rumors := func() int { return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID) }
				before := rumors()
				return heldRoute{
					plan: true,
					idx:  victimIdx, path: srPath(plan.ID, "respond-take-consent"), okCode: http.StatusOK,
					body: map[string]any{"agree": true},
					unchanged: func(t *testing.T) {
						require.Equal(t, before, rumors(), "the rolled-back take wrote a rumor")
						a, err := h.q.GetAssetByID(ctx, loot)
						require.NoError(t, err)
						require.Equal(t, h.tg.Players[victimIdx].ID, a.OwnerID, "the rolled-back take moved the asset")
						sr := h.resolutionData(plan.ID).SpreadRumors
						require.NotNil(t, sr.PendingTakeConsent, "the rolled-back consent cleared the request")
					},
				}
			},
		},
		{
			// Asking someone's consent saves the request and its line in the plan's one transaction
			// (srRequestTakeConsentHandler), under the lock the choice and the answer take.
			name: "spread_rumors request-take-consent (asks the victim)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				plan, prepIdx, _, loot := srReadyToTake(t, h, false)
				return heldRoute{
					plan: true,
					idx:  prepIdx, path: srPath(plan.ID, "request-take-consent"), okCode: http.StatusOK,
					body: map[string]any{
						"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
					},
					unchanged: func(t *testing.T) {
						require.Nil(t, h.resolutionData(plan.ID).SpreadRumors.PendingTakeConsent,
							"the rolled-back request is still pending")
					},
				}
			},
		},
		{
			// A take from yourself needs no one's agreement, so the request commits it on the spot
			// (srCommitTakeConsent): the choice, the rumor and the lines in one transaction.
			name: "spread_rumors request-take-consent (self-consent)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				prepIdx := h.focusPlayerIdx()
				target := h.seedPeer(prepIdx, "my own rumor target")
				loot := h.seedPeer(prepIdx, "my own loot")
				notes := "a whisper about myself"
				plan := h.prepare(PreparePlanRequest{
					PlanType: model.PlanSpreadRumors, TargetAssetID: &target, PreparationNotes: &notes,
				})
				h.jumpToRow(*plan.RowNumber)
				roll := h.resolveAndCast(plan.ID)
				require.NotNil(t, roll)
				h.forceRoll(roll.ID, makeOutcome, 1)
				rumors := func() int { return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID) }
				before := rumors()
				return heldRoute{
					plan: true,
					idx:  prepIdx, path: srPath(plan.ID, "request-take-consent"), okCode: http.StatusOK,
					body: map[string]any{
						"result": makeOutcome, "choices": []string{"take_asset"}, "take_asset_ids": []int64{loot},
					},
					unchanged: func(t *testing.T) {
						require.Equal(t, before, rumors(), "the rolled-back take wrote a rumor")
						require.False(t, committed(h, plan.ID), "the rolled-back take recorded the choice")
					},
				}
			},
		},
	}
	// The casts of the plans that open their roll after a narration or a decision: the plan's
	// state, the narration or log line, and the roll with its dice and participants are one
	// transaction (castPlanRoll), so a rollback leaves the plan as it was and announces nothing.
	for _, cc := range castCases() {
		cases = append(cases, heldRouteCase{
			name: "cast " + cc.name, players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, idx, path, body, _ := cc.setup(t, h)
				state := h.planStateText(planID)
				return heldRoute{
					idx: idx, path: path, body: body, okCode: cc.okCode, plan: true,
					unchanged: func(t *testing.T) {
						require.Zero(t, h.rollCount(planID), "the rolled-back cast made a roll")
						require.Equal(t, state, h.planStateText(planID), "the rolled-back cast changed the plan")
					},
				}
			},
		})
	}
	cases = append(cases, decreeHeldCases()...)
	cases = append(cases, warHeldCases()...)
	cases = append(cases, reaimHeldCases()...)
	cases = append(cases, chronicleMarHeldCases()...)
	cases = append(cases, duelHeldCases()...)
	cases = append(cases, festivityHeldCases()...)
	cases = append(cases, liaiseHeldCases()...)
	cases = append(cases, demandNarrateAndWarVoteHeldCases()...)
	cases = append(cases, councilHeldCases()...)
	cases = append(cases, closingAndTurnHeldCases()...)
	cases = append(cases, shakeUpHeldCases()...)
	cases = append(cases, joinTableHeldCase())
	// Recorded from origin/main before the change (BROADCAST_BASELINE=1).
	const (
		torn, grant, destroyed = model.EventMarginaliaTorn, model.EventSecretVisibilityGrant, model.EventAssetDestroyed
		post, rowState         = model.EventScenePostCreated, model.EventRowStateChanged
	)
	want := map[string][]string{
		// The vote that fills the ballot: the voter, the reveal and its line, then the stage.
		"difficulty vote (the last one)": {model.EventRollVoteCast, model.EventRollVoteResolved, post,
			model.EventRollStageChanged, rowState},
		"make_war join-war": {torn, grant, destroyed, post, post, model.EventWarPlayerJoined, post, rowState},
		"make_war pay-battle-cost": {torn, grant, destroyed, post, post, post,
			model.EventWarBattleCostPaid, rowState},
		"clandestinely_liaise share-choice": {torn, grant, destroyed, post, post, model.EventAssetTaken, grant, post,
			model.EventLiaiseChoicesRevealed, model.EventLiaisePhaseChanged, rowState},
		"clandestinely_liaise redelay-reveal": {model.EventRevealSubmitted, model.EventRevealComplete,
			model.EventPlanPrepared, post, post, model.EventLiaisePhaseChanged, model.EventPlanResolved, post, post,
			model.EventSceneEnded, rowState},
		// The single pick is spent, so the plan resolves itself after the handler returns.
		"seek_answers seek-cast-roll": {model.EventRollCreated, model.EventScenePostCreated, model.EventTruthDeclared,
			rowState},
		// The casts: the narration or line and the roll's event, in the order each route always
		// sent them (the post first for the two that say it before the roll exists).
		"cast spread_propaganda sp-cast-roll":        {post, model.EventRollCreated, rowState},
		"cast spread_rumors sr-cast-roll":            {post, model.EventRollCreated, rowState},
		"cast chronicle_histories cast-roll":         {model.EventRollCreated, post, rowState},
		"cast make_introductions finalize-peers":     {model.EventRollCreated, post, rowState},
		"cast propose_decree call-roll":              {model.EventRollCreated, post, rowState},
		"cast exchange_courtiers fair-trade decline": {post, model.EventRollCreated, rowState},
		// Recorded from origin/main: a decree's moves. A make's resource is announced before the
		// law, and enacting closes the plan and ends the council's scene.
		"propose_decree start-debate": {model.EventDecreeDebateStarted, post, rowState},
		"propose_decree amend-decree": {post, model.EventPlanChoiceApplied, rowState},
		"propose_decree skip-amend":   {post, rowState},
		"propose_decree set-addendum": {post, model.EventPlanChoiceApplied, rowState},
		"propose_decree enact-law (make)": {model.EventAssetCreated, model.EventLawEnacted, post,
			model.EventPlanResolved, post, post, model.EventSceneEnded, rowState},
		"propose_decree enact-law (mar)": {model.EventLawEnacted, post, model.EventPlanResolved, post, post,
			model.EventSceneEnded, rowState},
		"seek_answers declare-truth": {
			post,
			model.EventTruthDeclared,
			model.EventPlanResolved,
			post,
			rowState,
		},
		// The last answer closes the plan in its own transaction: its line and events come before
		// "resolved", and the row state is sent after the commit, so the one that used to sit between
		// the answer and "resolved" now follows it (the route's own comes last, as before).
		"seek_answers answer-question": {post, model.EventTruthDeclared, model.EventPlanChoiceApplied,
			model.EventPlanResolved, post, rowState, rowState},
		"make-choice (exchange_courtiers forfeit)": {model.EventAssetTaken, grant, post, model.EventPlanResolved,
			post, rowState},
		"spread_rumors respond-take-consent": {model.EventRumorCreated, post, model.EventAssetTaken, grant, post, post,
			model.EventRumorTakeConsentResolved, model.EventPlanResolved, post, rowState, rowState},
		"spread_rumors request-take-consent (asks the victim)": {post, model.EventRumorTakeConsentRequested, rowState},
		"spread_rumors request-take-consent (self-consent)": {
			model.EventRumorCreated,
			post,
			// No asset.taken or grant: the asset is already the taker's, so nothing moves.
			post,
			model.EventRumorTakeConsentResolved,
			model.EventPlanResolved,
			post,
			rowState,
			rowState,
		},
		"seek_answers veto-question":     {post, model.EventPlanChoiceApplied, rowState},
		"seek_answers ask-question":      {model.EventPlanChoiceApplied, rowState},
		"seek_answers break-resource":    {torn, grant, post, rowState},
		"seek_answers reveal-secret":     {post, grant, rowState},
		"seek_answers forfeit-step":      {post, model.EventPlanChoiceApplied, rowState},
		"spread_rumors break-target":     {torn, grant, post, rowState},
		"spread_rumors forfeit-step":     {post, model.EventPlanChoiceApplied, rowState},
		"spread_rumors sr-counter-rumor": {post, post, model.EventPlanChoiceApplied, rowState},
		"spread_propaganda give-peer":    {model.EventAssetTaken, grant, post, model.EventPlanResolved, post, rowState},
		"spread_propaganda break-self":   {torn, grant, post, model.EventPlanResolved, post, rowState},
		"spread_propaganda create-artifact": {model.EventAssetCreated, post, model.EventTruthDeclared, post,
			model.EventPlanChoiceApplied, model.EventPlanResolved, post, rowState},
		"spread_propaganda sp-forfeit-step": {post, model.EventPlanChoiceApplied, model.EventPlanResolved, post,
			rowState},
		"spread_propaganda sp-decline-counter": {post, model.EventPlanResolved, post, rowState},
		"spread_rumors hide-source":            {model.EventSecretCreated, post, post, rowState},
		"reveals submit (delay face)": {model.EventRevealSubmitted, model.EventRevealComplete, model.EventPlanPrepared,
			post, model.EventFocusChanged, post, model.EventRowAdvanced, post, rowState, rowState},
		// The close is in the move's transaction now, and the row state it sends after the commit is the
		// only one: the route no longer sends a second behind it (the arrival below is the same).
		"make_introductions introductions-mar broken_journey": {model.EventAssetCreated, post, torn, grant, post,
			model.EventPlanResolved, post, rowState},
		"make_introductions introductions-arrival": {model.EventAssetCreated, post, model.EventPlanResolved, post,
			rowState},
		// Recorded from the branch that made an arrival its own move: the asset, its two
		// lines, the arrival.
		"late-arrivals arrive": {model.EventAssetCreated, post, post, model.EventArrivalArrived, rowState},
		"chronicle_histories complete (a stand-in wraps the scene)": {model.EventPlanResolved, post, post,
			model.EventSceneEnded, post, rowState},
		// The two Prologue claims were recorded from this branch (the route took its game
		// lock and moved its broadcasts into the transaction in the same change): the
		// claim's own writes, each card's make or take, then the claim and the round
		// marker, and on the claim that ends the last round the ranking step last.
		// The take's note: its event and its line come straight after the took line.
		"prologue choose (a take)": {
			model.EventAssetCreated,
			post,
			model.EventAssetTaken,
			grant,
			post,
			model.EventMarginaliaAdded,
			post,
			model.EventAssetCreated,
			post,
			// The tile's other card is a heart, made: a made peer's serving marginalia follows its line.
			model.EventMarginaliaAdded,
			post,
			model.EventPrologueChoiceClaimed,
			model.EventPrologueTurnAdvanced,
		},
		// The capped add was recorded from this branch (the add moved into a transaction in the
		// same change): its event, then its chat line.
		"add marginalia (a card asset in the prologue)": {model.EventMarginaliaAdded, post},
		// A heart that is made is a peer, and its serving marginalia (event, then line) follows the
		// peer's own line. The claim that ends a round then posts the round-end line, after the round
		// marker, and after it the boundary opening the next round (on the last round there is none,
		// and the line comes before the ranking step). This claim ends round 1.
		"prologue choose (a make and ANY)": {model.EventAssetCreated, post, model.EventAssetCreated, post,
			model.EventMarginaliaAdded, post, post, model.EventPrologueChoiceClaimed, model.EventPrologueTurnAdvanced,
			post, post},
		// The last claim ranks everyone by points inside its own transaction: after the round-end line,
		// each track's ranking, then the rankings and the step, then the log's four lines (the three
		// tracks' standings and the boundary into the closing).
		"prologue choose (the last claim enters ranking)": {model.EventAssetCreated, post, model.EventAssetCreated,
			post, model.EventMarginaliaAdded, post, model.EventAssetCreated, post, model.EventMarginaliaAdded, post,
			model.EventPrologueChoiceClaimed, model.EventPrologueTurnAdvanced, post,
			model.EventPrologueTrackRanked, model.EventPrologueTrackRanked, model.EventPrologueTrackRanked,
			model.EventRankingsUpdated, model.EventPrologueRankingStepChanged, post, post, post, post},
		"make_introductions introductions-marginalia": {model.EventAssetCreated, post, post, model.EventPlanResolved,
			post, rowState},
		"exchange_courtiers fair-trade offer": {post, model.EventPlanChoiceApplied, rowState},
		"exchange_courtiers fair-trade accept": {model.EventAssetTaken, grant, model.EventAssetTaken, grant,
			post, post, post, model.EventPlanResolved, post, rowState},
		"exchange_courtiers messy-break": {model.EventMarginaliaTorn, grant, post, model.EventPlanResolved, post,
			rowState},
		"exchange_courtiers riposte-break": {model.EventMarginaliaTorn, grant, post, model.EventAssetTaken, grant,
			post, model.EventPlanResolved, post, rowState},
		"exchange_courtiers riposte-break (surrender)": {model.EventAssetTaken, grant, post, post,
			model.EventPlanResolved, post, rowState},
		"chronicle_histories make-step": {post, rowState},
		"make_demands draft-choice (the last pick)": {demandEventDraftPick, post, post, model.EventPlanResolved,
			post, rowState},
		// The moved target first, then the counter.
		"make_demands counter-demand": {model.EventPlanPrepared, model.EventPlanPrepared, demandEventPrepared, post,
			demandEventCounterPlaced, post, model.EventPlanResolved, post, rowState},
		"make_demands demand-leverage": {model.EventAssetLeveraged, demandEventLeverageSet, post, rowState},
		"make_demands demand-retarget": {demandEventRetargeted, post, rowState},
		// Preparing a plan: the plan and its line, the secret it stored and its line, then the pass.
		"prepare-plan": {model.EventPlanPrepared, post, model.EventFocusChanged, post, model.EventRowAdvanced, post,
			rowState},
		"prepare-plan (a secret rumor)": {model.EventPlanPrepared, post, model.EventSecretCreated, post,
			model.EventFocusChanged, post, model.EventRowAdvanced, post, rowState},
		"prepare-plan (a war)": {model.EventPlanPrepared, post, rowState},
	}
	want["make_war propose-peace"] = []string{model.EventWarPeaceProposed, post, rowState}
	want["make_war vote-peace (reject)"] = []string{model.EventWarPeaceVote, post, rowState}
	want["make_war withdraw-peace"] = []string{model.EventWarPeaceVote, post, rowState}
	// An answer that leaves the talks open, and the final offer, post no line (DECISIONS,
	// "Peace talks"): the event and the row's state redraw the play area.
	want["make_war answer-peace (changes)"] = []string{model.EventWarPeaceVote, rowState}
	want["make_war final-peace"] = []string{model.EventWarPeaceVote, rowState}
	// The treaty is read and sent after the commit, so it follows the closing line it used to
	// precede.
	want["make_war vote-peace (the last accept)"] = []string{model.EventWarPeaceVote, model.EventWarEnded,
		post, model.EventTreatyAgreed, rowState}
	want["make_war take-surrender-asset"] = []string{model.EventAssetTaken, grant, model.EventWarAssetSeized, post,
		rowState}
	want["exchange_courtiers reaim"] = []string{post, model.EventPlanChoiceApplied, rowState}
	cases = append(cases, makeDemandsHeldCases()...)
	cases = append(cases, prepareHeldCases()...)
	want["chronicle_histories mar-choice (break_artifact)"] = []string{torn, grant, destroyed, post, post, rowState}
	want["propose_duel elect-champion"] = []string{model.EventDuelChampionElected, post, rowState}
	want["propose_duel select-stakes (the second commit)"] = []string{
		post,
		post,
		model.EventDuelStakesSelected,
		rowState,
	}
	want["propose_duel bout-declare"] = []string{model.EventDuelBoutDeclared, post, rowState}
	// The two dice and the settling lines, the roll and its outcome, and last the bout
	// itself: the transaction's events go out at the commit, ahead of the route's own.
	want["propose_duel bout-respond (the last bout)"] = []string{post, post, model.EventRollCreated,
		model.EventDuelBoutsComplete, post, model.EventRollResolved, model.EventDuelBoutResolved, rowState}
	// Recorded with the case: the claim's own leverage, take, line and close go out
	// between the pools' line and the roll's outcome.
	want["propose_duel bout-respond (the last bout, the claim forced)"] = []string{post, post,
		model.EventRollCreated, model.EventDuelBoutsComplete, post, model.EventAssetLeveraged,
		model.EventAssetLeveraged, model.EventAssetTaken, grant, post, model.EventPlanResolved, post,
		model.EventRollResolved, model.EventDuelBoutResolved, rowState}
	want["host_festivity guest-roll (roll)"] = []string{model.EventRollCreated, model.EventFestivityGuestRolled,
		model.EventRollStageChanged, rowState}
	want["host_festivity guest-roll (opt out)"] = []string{post, model.EventFestivityGuestRolled, rowState}
	want["host_festivity guest-choice (break_self)"] = []string{torn, grant, destroyed, post, post, post,
		model.EventFestivityGuestChose, rowState}
	want["host_festivity host-choice (spread_rumor)"] = []string{model.EventRumorCreated, post,
		model.EventFestivityHostChose, rowState}
	want["host_festivity challenge-duel"] = []string{post, model.EventFestivityChallengeIssued, rowState}
	want["host_festivity respond-challenge (accept)"] = []string{post, post, post,
		model.EventFestivityDuelTriggered, model.EventPlanResolving, rowState}
	want["host_festivity insist-host-mar"] = []string{post, model.EventFestivityInsistHostMar, rowState}
	want["host_festivity resolve-host-mar (break_self)"] = []string{torn, grant, destroyed, post, post, post,
		model.EventFestivityUpdated, rowState}
	// The unclaimed make's line, the fallen-out peer's break, the newcomer, then the
	// plan's close and the scene it ends.
	want["host_festivity end-event"] = []string{post, torn, grant, post, model.EventAssetCreated, post, post,
		model.EventPlanResolved, post, post, model.EventSceneEnded, rowState}
	want["clandestinely_liaise advance-liaise"] = []string{model.EventLiaisePhaseChanged, rowState}
	want["clandestinely_liaise keep-secret (the second)"] = []string{model.EventSecretCreated, post,
		model.EventLiaiseKeepSecretSubmitted, model.EventLiaisePhaseChanged, rowState}
	want["make_demands demand-narrate"] = []string{post, model.EventRollCreated, rowState}
	want["make_war join-war (during the delay vote)"] = []string{model.EventWarPlayerJoined, post, rowState}
	want["propose_decree join-council"] = []string{model.EventAssetLeveraged, model.EventSceneStarted,
		model.EventDecreeCouncilJoined, post, rowState}
	want["propose_decree decline-council"] = []string{model.EventDecreeCouncilDeclined, post, rowState}
	want["prologue closing-ready (the last)"] = []string{model.EventFocusChanged, rowState, model.EventPhaseChanged,
		post, model.EventPrologueClosingReadyChg}
	want["turn refresh-assets"] = []string{model.EventAssetRefreshed, post, model.EventFocusChanged, post,
		model.EventRowAdvanced, post, rowState}
	want["shake-up spend (announce)"] = []string{model.EventShakeUpSpendOpened, post}
	want["shake-up pick (the last in the round)"] = []string{model.EventShakeUpRoundResolved, post}
	want["shake-up withdraw"] = []string{model.EventShakeUpPickWithdrawn}
	want["shake-up commit (pay a raised cost)"] = []string{model.EventAssetTaken, grant, post,
		model.EventShakeUpSpendCommitted}
	want["tables join"] = []string{model.EventPlayerJoined, model.EventAssetCreated, post}
	// Every site heldSiteCovered credits to a case must have that case here.
	names := map[string]bool{}
	for _, c := range cases {
		names[c.name] = true
	}
	for site, driving := range heldSiteCovered {
		for _, name := range driving {
			require.Truef(
				t,
				names[name],
				"heldSiteCovered says %q drives %s, and the table has no such case",
				name,
				site,
			)
		}
	}
	for _, c := range cases {
		c.want = want[c.name]
		t.Run(c.name, func(t *testing.T) { runHeldRouteCase(t, c) })
	}
}

// The mechanism on its own: effects that write and announce (a log post, an event),
// then a later statement in the same transaction fails. Nothing reaches the table and
// the post rolls back with the rest. Committed, the same effects arrive once, in order.
func TestInTx_ALaterFailingStatementAnnouncesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	gameID := h.tg.Game.ID
	frames := captureFrames(t, h.manager, gameID, h.tg.Players[0])
	deps := &PlanDeps{Store: h.store, Manager: h.manager}
	posts := func() int {
		all, err := h.q.ListGamePosts(ctx, gameID)
		require.NoError(t, err)
		return len(all)
	}
	before := posts()
	mark := len(eventTypes(t, frames()))

	effects := func(tx *PlanDeps) {
		EmitSystemPost(ctx, tx.Q, tx.Manager, gameID, "test.effect", model.SeverityDefault,
			"Something happened.", nil, nil, nil, nil)
		broadcastEvent(ctx, tx.Manager, gameID, model.EventAssetDestroyed, model.AssetIDPayload{AssetID: 1})
	}
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		effects(tx)
		// A later statement fails in Postgres: the transaction is aborted.
		_, err := tx.Q.CreateSystemPost(ctx, dbgen.CreateSystemPostParams{
			GameID: gameID, Body: "anchored to a row that does not exist", RowNumber: new(int16(99)),
		})
		require.Error(t, err)
		return err
	})
	require.Error(t, err)
	require.Empty(t, eventTypes(t, frames())[mark:], "a rolled-back transaction announced its effects")
	require.Equal(t, before, posts(), "the rolled-back post stands")

	require.NoError(t, deps.InTx(ctx, func(tx *PlanDeps) error {
		effects(tx)
		return nil
	}))
	require.Equal(t,
		[]string{model.EventScenePostCreated, model.EventAssetDestroyed},
		eventTypes(t, frames())[mark:])
	require.Equal(t, before+1, posts())
}

// An InTx opened inside another holds on the outer one's Manager: its own success
// announces nothing until the outermost transaction commits.
func TestInTx_NestedReleasesOnlyWithTheOutermostCommit(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	gameID := h.tg.Game.ID
	frames := captureFrames(t, h.manager, gameID, h.tg.Players[0])
	deps := &PlanDeps{Store: h.store, Manager: h.manager}
	mark := len(eventTypes(t, frames()))

	require.NoError(t, deps.InTx(ctx, func(tx *PlanDeps) error {
		broadcastEvent(ctx, tx.Manager, gameID, model.EventMarginaliaTorn, nil)
		require.NoError(t, tx.InTx(ctx, func(inner *PlanDeps) error {
			broadcastEvent(ctx, inner.Manager, gameID, model.EventAssetDestroyed, nil)
			return nil
		}))
		require.Empty(t, eventTypes(t, frames())[mark:], "the inner commit announced before the outer one")
		return nil
	}))
	require.Equal(t,
		[]string{model.EventMarginaliaTorn, model.EventAssetDestroyed},
		eventTypes(t, frames())[mark:])
}

// An InTx on a transaction's deps is a savepoint of that transaction, not a second
// one on the pool: it shares the outer connection, so it can take a lock the outer
// transaction holds (a second connection would wait on it for ever), and its rows
// roll back with the outer ones.
func TestInTx_NestedIsASavepointOfTheOuterTransaction(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	gameID := h.tg.Game.ID
	plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0], model.PlanSeekAnswers, model.CategoryKnowledge, 3)
	deps := &PlanDeps{Store: h.store, Manager: h.manager}
	posts := func() int {
		all, err := h.q.ListGamePosts(context.Background(), gameID)
		require.NoError(t, err)
		return len(all)
	}
	before := posts()

	// A second connection would block on the outer lock; the deadline turns that into
	// a failure instead of a hang.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		_, err := tx.Q.LockPlanForUpdate(ctx, plan.ID)
		require.NoError(t, err)
		require.NoError(t, tx.InTx(ctx, func(inner *PlanDeps) error {
			_, err := inner.Q.LockPlanForUpdate(ctx, plan.ID)
			require.NoError(t, err, "the nested InTx could not take the outer transaction's lock")
			EmitSystemPost(ctx, inner.Q, inner.Manager, gameID, "test.nested", model.SeverityDefault,
				"Written in the nested transaction.", nil, nil, nil, nil)
			return nil
		}))
		return errForcedRollback
	})
	require.ErrorIs(t, err, errForcedRollback)
	require.Equal(t, before, posts(), "the nested transaction's post outlived the outer rollback")
}

// makeDemandsHeldCases are Make Demands' moves, each on the seed its own tests use.
func makeDemandsHeldCases() []heldRouteCase {
	stillResolving := func(t *testing.T, h *planLifecycle, id int64) {
		require.Equal(t, model.PlanResolving, mustGetPlan(t, h, id).Status, "the rolled-back close stands")
	}
	return []heldRouteCase{
		{
			// The pick, the winners and the demand's close.
			name: "make_demands draft-choice (the last pick)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				demand := seedDraftOn(t, h, 3)
				return heldRoute{
					plan: true,
					idx:  1, path: planPath(demand.ID, "draft-choice"), okCode: http.StatusOK,
					body: map[string]any{"option": mdPickOrder[3]},
					unchanged: func(t *testing.T) {
						stillResolving(t, h, demand.ID)
						require.Len(t, mdData(t, h, demand.ID).MakeDemands.DraftChoices, 3)
					},
				}
			},
		},
		{
			// The counter's plan, its flag and lines, and the demand's close.
			name: "make_demands counter-demand", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				demand, x := seedMarredOn(t, h)
				return heldRoute{
					plan: true, movedPlans: 1,
					idx: 1, path: planPath(demand.ID, "counter-demand"), okCode: http.StatusOK,
					body: map[string]any{"target_plan_id": x.ID},
					unchanged: func(t *testing.T) {
						stillResolving(t, h, demand.ID)
						require.Empty(t, demandsOn(t, h, x.ID))
					},
				}
			},
		},
		{
			name: "make_demands demand-leverage", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				target, peer, _ := seedLeverageOn(t, h)
				return heldRoute{
					plan: true,
					idx:  0, path: planPath(target.ID, "demand-leverage"), okCode: http.StatusOK,
					body: map[string]any{"asset_ids": []int64{peer}},
					unchanged: func(t *testing.T) {
						require.False(t, mdData(t, h, target.ID).DemandLeverageFinalized)
					},
				}
			},
		},
		{
			name: "make_demands demand-retarget", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				target, from, to := seedRetargetOn(t, h)
				return heldRoute{
					plan: true,
					idx:  0, path: planPath(target.ID, "demand-retarget"), okCode: http.StatusOK,
					body: map[string]any{"target_asset_id": to},
					unchanged: func(t *testing.T) {
						require.Equal(t, from, *mustGetPlan(t, h, target.ID).TargetAssetID)
					},
				}
			},
		},
	}
}

// chronicleMarHeldCases is Chronicle Histories' mar choice.
func chronicleMarHeldCases() []heldRouteCase {
	return []heldRouteCase{{
		// A break of an artifact's last note, by someone who has not read the secret on
		// it: the tear, the grant, the destruction, the choice and its step.
		name: "chronicle_histories mar-choice (break_artifact)", players: 3,
		setup: func(t *testing.T, h *planLifecycle) heldRoute {
			ctx := context.Background()
			notes := "the lost charter"
			plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
			preparer := h.preparerIdxFor(plan.ID)
			owner, chooser := (preparer+1)%3, (preparer+2)%3
			saPinKnowledgeRank(t, h, plan.PreparerID, 3)
			h.jumpToRow(*plan.RowNumber)
			require.Nil(t, h.resolve(plan.ID))
			artifact, margs := chSeedArtifact(t, h, owner, "The Old Crown", 1)
			h.seedSecret(artifact, owner, "It is paste.")
			roll := chCastRoll(t, h, plan.ID, artifact)
			h.forceRoll(roll.ID, marOutcome, roll.Difficulty-1)
			// made reads whether the choice and its break stand.
			made := func(t *testing.T, want bool) {
				m, err := h.q.GetMarginaliaByID(ctx, margs[0])
				require.NoError(t, err)
				require.Equal(t, want, m.IsTorn, "the artifact's note")
				a, err := h.q.GetAssetByID(ctx, artifact)
				require.NoError(t, err)
				require.Equal(t, want, a.IsDestroyed, "the artifact")
				require.Equal(t, want, len(h.resolutionData(plan.ID).MakeMarChoices) == 1, "the recorded choice")
			}
			return heldRoute{
				idx: chooser, path: planPath(plan.ID, "mar-choice"), okCode: http.StatusOK, plan: true,
				body:      map[string]any{"choice": "break_artifact", "asset_id": artifact, "marginalia_id": margs[0]},
				unchanged: func(t *testing.T) { made(t, false) },
				changed:   func(t *testing.T) { made(t, true) },
			}
		},
	}}
}

// duelHeldCases are Propose Duel's champion, stakes and bouts.
func duelHeldCases() []heldRouteCase {
	ctx := context.Background()
	duelState := func(t *testing.T, h *planLifecycle, planID int64) game.DuelResolutionData {
		rd := h.resolutionData(planID)
		return *rd.EnsureDuel()
	}
	// toBouts is a duel with one stake a side at its first bout, at difficulty 1
	// (seedDuelToBouts). The stakes' dice are still to be rolled or pinned.
	toBouts := func(t *testing.T, h *planLifecycle) (planID int64, prepIdx, targIdx int, theirs int64) {
		prep := h.focusPlayerIdx()
		targIdx = (prep + 1) % len(h.tg.Players)
		mine := h.seedPeer(prep, "my stake")
		theirs = h.seedPeer(targIdx, "their stake")
		planID, prepIdx = seedDuelToBouts(t, h, targIdx, []int64{mine}, []int64{theirs})
		return planID, prepIdx, targIdx, theirs
	}
	declare := func(t *testing.T, h *planLifecycle, planID int64, prepIdx int) map[string]any {
		return map[string]any{
			"stake_id":    firstUnresolvedStakeID(t, h, planID, h.tg.Players[prepIdx].ID),
			"declaration": "high",
		}
	}
	// lastBout is the target's answer to the only bout, the stakes' dice pinned: they
	// decide whether the roll's outcome leaves the claim to a player or applies it
	// there and then, which is another transaction's worth of effects.
	lastBout := func(t *testing.T, h *planLifecycle, prepDie, targDie int16, claimed bool) heldRoute {
		planID, prepIdx, targIdx, theirs := toBouts(t, h)
		pinDuelDice(t, h, planID, prepIdx, targIdx, prepDie, targDie)
		code, body := h.post(prepIdx, duelRoute(planID, "bout-declare"), declare(t, h, planID, prepIdx))
		require.Equalf(t, http.StatusOK, code, "the declare: %v", body)
		answered := func(t *testing.T, want bool) {
			bout, err := h.q.GetLatestDuelBout(ctx, planID)
			require.NoError(t, err)
			require.Equal(t, want, bout.ResolvedAt.Valid, "the bout")
			rolls := 0
			if want {
				rolls = 1
			}
			require.Equal(t, rolls, h.rollCount(planID), "the final roll")
			status, owner := model.PlanResolving, targIdx
			if want && claimed {
				status, owner = model.PlanResolved, prepIdx
			}
			got, _ := planStatusOf(t, h, planID)
			require.Equal(t, status, got, "the plan")
			stake, err := h.q.GetAssetByID(ctx, theirs)
			require.NoError(t, err)
			require.Equal(t, h.tg.Players[owner].ID, stake.OwnerID, "the target's stake")
			require.Equal(t, want && claimed, stake.IsLeveraged, "the target's stake")
		}
		return heldRoute{
			idx: targIdx, path: duelRoute(planID, "bout-respond"), okCode: http.StatusOK, plan: true,
			body: map[string]any{
				"stake_id": firstUnresolvedStakeID(t, h, planID, h.tg.Players[targIdx].ID),
			},
			unchanged: func(t *testing.T) { answered(t, false) },
			changed:   func(t *testing.T) { answered(t, true) },
		}
	}
	return []heldRouteCase{
		{
			// Nothing in the transaction announces: the election's event and line follow it.
			name: "propose_duel elect-champion", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, _ := seedDuelInSetup(t, h)
				champion := h.seedPeer(prepIdx, "a champion")
				elected := func(t *testing.T, want bool) {
					require.Equal(t, want, duelState(t, h, planID).PreparerChampionDeclared, "the election")
				}
				return heldRoute{
					idx: prepIdx, path: duelRoute(planID, "elect-champion"), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"asset_id": champion},
					unchanged: func(t *testing.T) { elected(t, false) },
					changed:   func(t *testing.T) { elected(t, true) },
				}
			},
		},
		{
			// The second commit reveals both counts and moves the duel to its bouts.
			name: "propose_duel select-stakes (the second commit)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, targIdx := seedDuelInSetup(t, h)
				mine := h.seedPeer(prepIdx, "my stake")
				theirs := h.seedPeer(targIdx, "their stake")
				code, body := h.post(prepIdx, duelRoute(planID, "select-stakes"),
					map[string]any{"asset_ids": []int64{mine}})
				require.Equalf(t, http.StatusOK, code, "the first commit: %v", body)
				staked := func(t *testing.T, stakes int, phase game.DuelPhase) {
					require.Equal(t, stakes,
						h.count(`SELECT count(*) FROM duel_staked_assets WHERE plan_id = $1`, planID), "the stakes")
					require.Equal(t, phase, duelState(t, h, planID).Phase, "the duel's phase")
				}
				return heldRoute{
					idx: targIdx, path: duelRoute(planID, "select-stakes"), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"asset_ids": []int64{theirs}},
					unchanged: func(t *testing.T) { staked(t, 1, duelPhaseSetup) },
					changed:   func(t *testing.T) { staked(t, 2, duelPhaseBouts) },
				}
			},
		},
		{
			name: "propose_duel bout-declare", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, prepIdx, _, _ := toBouts(t, h)
				declared := func(t *testing.T, bouts int) {
					require.Equal(t, bouts,
						h.count(`SELECT count(*) FROM duel_bouts WHERE plan_id = $1`, planID), "the bouts")
					require.EqualValues(t, bouts, duelState(t, h, planID).CurrentBout, "the bout counter")
				}
				return heldRoute{
					idx: prepIdx, path: duelRoute(planID, "bout-declare"), okCode: http.StatusOK, plan: true,
					body:      declare(t, h, planID, prepIdx),
					unchanged: func(t *testing.T) { declared(t, 0) },
					changed:   func(t *testing.T) { declared(t, 1) },
				}
			},
		},
		{
			// The last bout: its result, the initiative, the final roll with its dice, and
			// the roll settled, all in one transaction. A mar: the opponent may take or
			// spare, so the duel waits for them.
			name: "propose_duel bout-respond (the last bout)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				return lastBout(t, h, targetSweepsPrep, targetSweepsTarg, false)
			},
		},
		{
			// A make whose result covers the one stake: the claim is no choice, so the
			// same transaction also takes it and resolves the plan.
			name: "propose_duel bout-respond (the last bout, the claim forced)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				return lastBout(t, h, preparerSweepsPrep, preparerSweepsTarg, true)
			},
		},
	}
}

// festivityHeldCases are Host Festivity's eight routes, each a caller of hfRunLocked.
// What a route's helpers say is held until that transaction commits; the route's own
// event and row state follow it.
func festivityHeldCases() []heldRouteCase {
	ctx := context.Background()
	// festivity is a socialising festivity: its plan, the host's seat and two guests'.
	festivity := func(t *testing.T, h *planLifecycle) (planID int64, host, guest, other int) {
		plan, host := hfPrepareToSocializing(t, h)
		return plan.ID, host, (host + 1) % 3, (host + 2) % 3
	}
	// rolled has guest roll and settles the roll to outcome.
	rolled := func(t *testing.T, h *planLifecycle, planID int64, guest int, outcome string) {
		h.forceRoll(hfStartRoll(t, h, planID, guest), outcome, 0)
	}
	// route is a festivity move whose writes show in the plan's state.
	route := func(h *planLifecycle, planID int64, idx int, name string, okCode int, body any) heldRoute {
		before := h.planStateText(planID)
		return heldRoute{
			idx: idx, path: planPath(planID, name), body: body, okCode: okCode, plan: true,
			unchanged: func(t *testing.T) {
				require.Equal(t, before, h.planStateText(planID), "the rolled-back move changed the festivity")
			},
			changed: func(t *testing.T) {
				require.NotEqual(t, before, h.planStateText(planID), "the move left the festivity as it was")
			},
		}
	}
	// also adds a check of the board beside the plan's state: read must give the same
	// answer after a rollback, and another after the commit.
	also := func(t *testing.T, r heldRoute, what string, read func(t *testing.T) any) heldRoute {
		before, unchanged, changed := read(t), r.unchanged, r.changed
		r.unchanged = func(t *testing.T) {
			unchanged(t)
			require.Equalf(t, before, read(t), "the rolled-back move changed %s", what)
		}
		r.changed = func(t *testing.T) {
			changed(t)
			require.NotEqualf(t, before, read(t), "the move left %s as it was", what)
		}
		return r
	}
	// torn reads whether marginalia id is torn.
	torn := func(h *planLifecycle, id int64) func(t *testing.T) any {
		return func(t *testing.T) any {
			m, err := h.q.GetMarginaliaByID(ctx, id)
			require.NoError(t, err)
			return m.IsTorn
		}
	}
	rumors := func(h *planLifecycle) func(t *testing.T) any {
		return func(*testing.T) any {
			return h.count(`SELECT count(*) FROM rumors WHERE game_id = $1`, h.tg.Game.ID)
		}
	}
	rolls := func(h *planLifecycle, planID int64) func(t *testing.T) any {
		return func(*testing.T) any { return h.rollCount(planID) }
	}
	move := func(name string, setup func(*testing.T, *planLifecycle) heldRoute) heldRouteCase {
		return heldRouteCase{name: "host_festivity " + name, players: 3, setup: setup}
	}
	return []heldRouteCase{
		move("guest-roll (roll)", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, _, guest, _ := festivity(t, h)
			r := route(h, planID, guest, "guest-roll", http.StatusCreated, map[string]any{"action": "roll"})
			return also(t, r, "the dice rolls", rolls(h, planID))
		}),
		move("guest-roll (opt out)", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, _, guest, _ := festivity(t, h)
			return route(h, planID, guest, "guest-roll", http.StatusOK, map[string]any{"action": "opt_out"})
		}),
		// The guest's mar tears their main character's last note: the tear, the destruction
		// and the lines are all inside the transaction.
		move("guest-choice (break_self)", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, host, guest, _ := festivity(t, h)
			mc, margs := hfSeedMCMarginalia(t, h, guest, 1)
			h.seedSecret(mc, host, "A bastard's child.")
			rolled(t, h, planID, guest, marOutcome)
			r := route(h, planID, guest, "guest-choice", http.StatusOK,
				map[string]any{"choice": "break_self", "marginalia_id": margs[0]})
			return also(t, r, "the main character's note", torn(h, margs[0]))
		}),
		move("host-choice (spread_rumor)", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, host, _, _ := festivity(t, h)
			r := route(h, planID, host, "host-choice", http.StatusOK,
				map[string]any{"choice": "spread_rumor", "rumor_text": "The wine is watered."})
			return also(t, r, "the rumors", rumors(h))
		}),
		move("challenge-duel", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, _, guest, other := festivity(t, h)
			rolled(t, h, planID, guest, makeOutcome)
			return route(h, planID, guest, "challenge-duel", http.StatusCreated,
				hfChallengeBody(h.tg.Players[other].ID))
		}),
		// Accepting makes the nested duel (its plan, its prepared line, its setup) in the
		// same transaction as the festivity's pause on it.
		move("respond-challenge (accept)", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, host, guest, _ := festivity(t, h)
			code, body := hfHostDuel(t, h, planID, host, h.tg.Players[guest].ID)
			require.Equalf(t, http.StatusCreated, code, "the challenge: %v", body)
			r := route(h, planID, guest, "respond-challenge", http.StatusCreated, map[string]any{"accept": true})
			return also(t, r, "the duel plans", func(*testing.T) any {
				return h.count(`SELECT count(*) FROM plans WHERE game_id = $1 AND plan_type = $2`,
					h.tg.Game.ID, model.PlanProposeDuel)
			})
		}),
		move("insist-host-mar", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, _, guest, _ := festivity(t, h)
			hfGuestRoll(t, h, planID, guest, makeOutcome, "spread_rumor", map[string]any{"rumor_text": "a whisper"})
			return route(h, planID, guest, "insist-host-mar", http.StatusOK, nil)
		}),
		move("resolve-host-mar (break_self)", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, host, guest, _ := festivity(t, h)
			mc, margs := hfSeedMCMarginalia(t, h, host, 1)
			h.seedSecret(mc, guest, "The host is in debt.")
			hfGuestRoll(t, h, planID, guest, makeOutcome, "spread_rumor", map[string]any{"rumor_text": "a whisper"})
			code, body := h.post(guest, planPath(planID, "insist-host-mar"), nil)
			require.Equalf(t, http.StatusOK, code, "the insistence: %v", body)
			r := route(h, planID, host, "resolve-host-mar", http.StatusOK, map[string]any{
				"insister_id": h.tg.Players[guest].ID, "mar_option": "break_self", "marginalia_id": margs[0],
			})
			return also(t, r, "the host's note", torn(h, margs[0]))
		}),
		// Ending settles what is left in the centre (a fallen-out peer goes back broken,
		// an unclaimed newcomer arrives) and resolves the plan, all at once.
		move("end-event", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, host, guest, other := festivity(t, h)
			peer, first := h.seedPeerWithMarginalia(guest, "Old Friend")
			_, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
				AssetID: peer, Position: 2, Text: "another note",
			})
			require.NoError(t, err)
			hfGuestRoll(t, h, planID, guest, marOutcome, "disagreement", map[string]any{"asset_id": peer})
			code, body := h.post(other, planPath(planID, "guest-roll"), map[string]any{"action": "opt_out"})
			require.Equalf(t, http.StatusOK, code, "the other guest opts out: %v", body)
			// Hosting, the mar and the opt-out: three makes, one of them an introduction
			// nobody claims.
			for _, taken := range []map[string]any{
				{"choice": "introduce_peer", "peer_name": "A Stranger", "peer_marginalia": []string{"a trait"}},
				{"choice": "spread_rumor", "rumor_text": "The band is drunk."},
			} {
				code, body = h.post(host, planPath(planID, "host-choice"), taken)
				require.Equalf(t, http.StatusOK, code, "the host's make: %v", body)
			}
			r := route(h, planID, host, "end-event", http.StatusOK, nil)
			r = also(t, r, "the fallen-out peer's note", torn(h, first))
			r = also(t, r, "the newcomer", func(t *testing.T) any { return miAssetNamed(t, h, "A Stranger") != nil })
			return also(t, r, "the plan's status", func(t *testing.T) any { return mustGetPlan(t, h, planID).Status })
		}),
	}
}

// liaiseHeldCases are Clandestinely Liaise's advance and its second kept secret.
func liaiseHeldCases() []heldRouteCase {
	ctx := context.Background()
	// meeting is a liaison started, waiting in its first phase. The preparer is seat 0
	// and the partner seat 1.
	meeting := func(t *testing.T, h *planLifecycle) int64 {
		preparerPeer, _ := h.seedPeerWithMarginalia(0, "preparer's confidant")
		partnerPeer, _ := h.seedPeerWithMarginalia(1, "partner's confidant")
		partnerID := h.tg.Players[1].ID
		notes := "a meeting under the bridge"
		plan := h.prepare(PreparePlanRequest{
			PlanType: model.PlanClandestinelyLiaise, TargetPlayerID: &partnerID,
			PreparerPeerID: &preparerPeer, PartnerPeerID: &partnerPeer, PreparationNotes: &notes,
		})
		rd := loadResolutionData(plan.ResolutionData)
		ld := rd.EnsureLiaise()
		require.NotNil(t, ld.DelayRevealID)
		clSubmitReveal(t, h, *ld.DelayRevealID, 0, 2)
		clSubmitReveal(t, h, *ld.DelayRevealID, 1, 2)
		refreshed := mustGetPlan(t, h, plan.ID)
		require.NotNil(t, refreshed.RowNumber)
		h.jumpToRow(*refreshed.RowNumber)
		require.Nil(t, h.resolve(plan.ID))
		return plan.ID
	}
	phase := func(t *testing.T, h *planLifecycle, planID int64) LiaisePhase {
		rd := h.resolutionData(planID)
		return rd.EnsureLiaise().Phase
	}
	return []heldRouteCase{
		{
			name: "clandestinely_liaise advance-liaise", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID := meeting(t, h)
				at := func(t *testing.T, want LiaisePhase) {
					require.Equal(t, want, phase(t, h, planID), "the meeting's phase")
				}
				return heldRoute{
					idx: 0, path: planPath(planID, "advance-liaise"), okCode: http.StatusOK, plan: true,
					unchanged: func(t *testing.T) { at(t, LiaiseTogetherAtLast) },
					changed:   func(t *testing.T) { at(t, LiaiseSecretsWeKeep) },
				}
			},
		},
		{
			// The second secret is stored and moves the meeting on.
			name: "clandestinely_liaise keep-secret (the second)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID := meeting(t, h)
				clAdvance(t, h, planID)
				clKeepSecret(t, h, planID, 0)
				mine := h.mainCharacterID(1)
				kept := func(t *testing.T, secrets int, want LiaisePhase) {
					got, err := h.q.ListSecretsByAsset(ctx, mine)
					require.NoError(t, err)
					require.Len(t, got, secrets, "the partner's secrets")
					require.Equal(t, want, phase(t, h, planID), "the meeting's phase")
				}
				return heldRoute{
					idx: 1, path: planPath(planID, "keep-secret"), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"asset_id": mine},
					unchanged: func(t *testing.T) { kept(t, 0, LiaiseSecretsWeKeep) },
					changed:   func(t *testing.T) { kept(t, 1, LiaiseThingsWeShare) },
				}
			},
		},
	}
}

// demandNarrateAndWarVoteHeldCases are Make Demands' narration and a join made while a
// Make War's delay is still being voted on.
func demandNarrateAndWarVoteHeldCases() []heldRouteCase {
	return []heldRouteCase{
		{
			// The narration's post, the roll and the closed step are one transaction.
			name: "make_demands demand-narrate", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				_, demand, demander, _, _ := demandParkedAtNarration(t, h)
				const text = "The ledgers were always mine."
				narrated := func(t *testing.T, n int) {
					require.Equal(t, n, narrationPosts(t, h, text), "the narration's posts")
					require.Equal(t, n, h.rollCount(demand.ID), "the roll")
					require.Equal(t, n == 1, mdNarrationDone(h, demand.ID), "the narration step")
				}
				return heldRoute{
					idx: demander, path: demandNarratePath(demand.ID), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"narration": text},
					unchanged: func(t *testing.T) { narrated(t, 0) },
					changed:   func(t *testing.T) { narrated(t, 1) },
				}
			},
		},
		{
			name: "make_war join-war (during the delay vote)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				s := newJoinDelayScene(t, h)
				joiner := s.outsider(h, 0)
				joined := func(t *testing.T, want bool) {
					id := h.tg.Players[joiner].ID
					_, in := warParticipantSide(t, h, s.warID, id)
					require.Equal(t, want, in, "the joiner's side")
					entries, _ := entryState(t, h, s.revealID)
					_, voting := entries[id]
					require.Equal(t, want, voting, "the joiner's vote")
				}
				return heldRoute{
					idx: joiner, path: warRoute(s.plan.ID, "join-war"), okCode: http.StatusOK, plan: true,
					body:      joinBody(game.WarSideEnemy),
					unchanged: func(t *testing.T) { joined(t, false) },
					changed:   func(t *testing.T) { joined(t, true) },
				}
			},
		},
	}
}

// councilHeldCases are a player below the preparer joining a decree's council, or
// declining to.
func councilHeldCases() []heldRouteCase {
	ctx := context.Background()
	// debating is a decree the monarch opened for debate, with seats 1 and 2 to decide.
	debating := func(t *testing.T, h *planLifecycle) (planID int64, joiner int) {
		plan := pdPrepareAndResolve(t, h, 0)
		return plan.ID, (h.preparerIdxFor(plan.ID) + 1) % 3
	}
	return []heldRouteCase{
		{
			name: "propose_decree join-council", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, joiner := debating(t, h)
				peer := h.seedPeer(joiner, "a spare peer")
				joined := func(t *testing.T, want bool) {
					a, err := h.q.GetAssetByID(ctx, peer)
					require.NoError(t, err)
					require.Equal(t, want, a.IsLeveraged, "the asset paid for the seat")
					require.Equal(t, want,
						slices.Contains(pdData(t, h, planID).SignatoryPlayerIDs, h.tg.Players[joiner].ID), "the seat")
				}
				return heldRoute{
					idx: joiner, path: planPath(planID, "join-council"), okCode: http.StatusOK, plan: true,
					body:      map[string]any{"asset_ids": []int64{peer}},
					unchanged: func(t *testing.T) { joined(t, false) },
					changed:   func(t *testing.T) { joined(t, true) },
				}
			},
		},
		{
			name: "propose_decree decline-council", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				planID, joiner := debating(t, h)
				declined := func(t *testing.T, want bool) {
					require.Equal(t, want,
						slices.Contains(pdData(t, h, planID).DeclinedPlayerIDs, h.tg.Players[joiner].ID), "the decline")
				}
				return heldRoute{
					idx: joiner, path: planPath(planID, "decline-council"), okCode: http.StatusOK, plan: true,
					unchanged: func(t *testing.T) { declined(t, false) },
					changed:   func(t *testing.T) { declined(t, true) },
				}
			},
		},
	}
}

// adopt points the harness at another game, with a session for each of its players:
// for a route the seeded main-event game cannot be brought to. The frames are then that
// game's.
func (h *planLifecycle) adopt(g dbgen.Game, players []dbgen.Player) {
	h.t.Helper()
	h.tg = testGame{Game: g, Players: players}
	h.tokens = nil
	for _, p := range players {
		h.addSession(p.AccountID)
	}
}

// addSession signs accountID in and returns the playerIdx post takes for that session.
func (h *planLifecycle) addSession(accountID int64) int {
	h.t.Helper()
	token, err := db.NewCookieToken()
	require.NoError(h.t, err)
	_, err = h.q.CreateSession(context.Background(), dbgen.CreateSessionParams{Token: token, AccountID: accountID})
	require.NoError(h.t, err)
	h.tokens = append(h.tokens, token)
	return len(h.tokens) - 1
}

// closingAndTurnHeldCases are the Prologue's last Ready and step five's refresh.
func closingAndTurnHeldCases() []heldRouteCase {
	ctx := context.Background()
	return []heldRouteCase{
		{
			// The last Ready starts the main event: the record's rows, the focus, the
			// phase and the lines are in the Ready's transaction.
			name: "prologue closing-ready (the last)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				g, players := newClosingGame(t, h.q, 4) // at four there is no extra peer to make
				h.adopt(g, players)
				path := "/api/tables/" + strconv.FormatInt(g.ID, 10) + "/prologue/closing-ready"
				ready := map[string]any{"ready": true}
				for seat := range 3 {
					code, body := h.post(seat, path, ready)
					require.Equalf(t, http.StatusOK, code, "ready: %v", body)
				}
				at := func(t *testing.T, readies int, phase model.GamePhase) {
					got, err := h.q.GetGameByID(ctx, g.ID)
					require.NoError(t, err)
					require.Equal(t, phase, got.Phase, "the game's phase")
					require.Equal(t, readies,
						h.count(`SELECT count(*) FROM prologue_closing_ready WHERE game_id = $1 AND ready`, g.ID),
						"the Readies")
				}
				return heldRoute{
					idx: 3, path: path, okCode: http.StatusOK, body: ready,
					unchanged: func(t *testing.T) { at(t, 3, model.PhasePrologue) },
					changed:   func(t *testing.T) { at(t, 4, model.PhaseMainEvent) },
				}
			},
		},
		{
			// The refresh and the focus pass commit together; everything they say
			// follows the commit.
			name: "turn refresh-assets", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				focus := h.focusPlayerIdx()
				h.finishTurnScene(focus)
				peer := h.seedPeer(focus, "a tired peer")
				_, err := h.pool.Exec(ctx, `UPDATE assets SET is_leveraged = true WHERE id = $1`, peer)
				require.NoError(t, err)
				at := func(t *testing.T, refreshed bool) {
					a, err := h.q.GetAssetByID(ctx, peer)
					require.NoError(t, err)
					require.Equal(t, !refreshed, a.IsLeveraged, "the asset")
					require.Equal(t, !refreshed, h.focusPlayerIdx() == focus, "the focus marker's holder")
				}
				return heldRoute{
					idx: focus, okCode: http.StatusOK, body: map[string]any{"asset_ids": []int64{peer}},
					path:      "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/refresh-assets",
					unchanged: func(t *testing.T) { at(t, false) },
					changed:   func(t *testing.T) { at(t, true) },
				}
			},
		},
	}
}

// shakeUpHeldCases are the Shake-Up's four moves on a spend.
func shakeUpHeldCases() []heldRouteCase {
	ctx := context.Background()
	// spending is a three-player Shake-Up whose seat to spend is up: the spender and
	// the two who react.
	spending := func(t *testing.T, h *planLifecycle) (spender, a, b int) {
		names := []string{"su1-" + randSuffix(), "su2-" + randSuffix(), "su3-" + randSuffix()}
		seeded, err := gametest.SeedShakeUp(ctx, h.q, names,
			gametest.WithShakeUpStep(game.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
		require.NoError(t, err)
		h.adopt(seeded.Game, seeded.Players)
		actor, err := currentShakeUpActor(ctx, h.q, seeded.Game.ID, *seeded.Game.ShakeUpCategory)
		require.NoError(t, err)
		spender = slices.IndexFunc(seeded.Players, func(p dbgen.Player) bool { return p.ID == actor })
		require.GreaterOrEqual(t, spender, 0, "the seat to spend")
		return spender, (spender + 1) % 3, (spender + 2) % 3
	}
	path := func(h *planLifecycle, move string) string {
		return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/shake-up/" + move
	}
	// takeAPeer is a spend aimed at seat target's peer, which carries a secret.
	takeAPeer := func(t *testing.T, h *planLifecycle, target int) (int64, map[string]any) {
		peer := targetPeerAsset(t, h.q, h.tg.Players[target].ID).ID
		h.seedSecret(peer, target, "In someone's pay.")
		return peer, map[string]any{"option_key": game.ShakeUpOptTakePeer, "target_asset_id": peer}
	}
	announce := func(t *testing.T, h *planLifecycle, spender int, body map[string]any) int64 {
		code, resp := h.post(spender, path(h, "spend"), body)
		require.Equalf(t, http.StatusOK, code, "the announce: %v", resp)
		return int64(resp["spend"].(map[string]any)["id"].(float64))
	}
	pick := func(t *testing.T, h *planLifecycle, seat int, spend int64, move int) {
		code, resp := h.post(seat, path(h, "pick"), map[string]any{"spend_id": spend, "round": 1, "move": move})
		require.Equalf(t, http.StatusOK, code, "the pick: %v", resp)
	}
	tokens := func(t *testing.T, h *planLifecycle, seat int) int {
		n, err := h.q.GetShakeUpTokens(ctx, h.tg.Players[seat].ID)
		require.NoError(t, err)
		return int(n)
	}
	picks := func(h *planLifecycle, spend int64) int {
		return h.count(`SELECT count(*) FROM shake_up_picks WHERE spend_id = $1`, spend)
	}
	return []heldRouteCase{
		{
			name: "shake-up spend (announce)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				spender, a, _ := spending(t, h)
				_, body := takeAPeer(t, h, a)
				at := func(t *testing.T, spends, left int) {
					require.Equal(t, spends,
						h.count(`SELECT count(*) FROM shake_up_spends WHERE game_id = $1`, h.tg.Game.ID), "the spends")
					require.Equal(t, left, tokens(t, h, spender), "the spender's tokens")
				}
				return heldRoute{
					idx: spender, path: path(h, "spend"), okCode: http.StatusOK, body: body,
					unchanged: func(t *testing.T) { at(t, 0, 5) },
					changed:   func(t *testing.T) { at(t, 1, 4) },
				}
			},
		},
		{
			// The last pick in resolves the round: the burned tokens, the round, its
			// line and its event.
			name: "shake-up pick (the last in the round)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				spender, a, b := spending(t, h)
				_, body := takeAPeer(t, h, a)
				spend := announce(t, h, spender, body)
				pick(t, h, a, spend, 1)
				at := func(t *testing.T, in, rounds, left int) {
					require.Equal(t, in, picks(h, spend), "the picks")
					require.Equal(t, rounds,
						h.count(`SELECT count(*) FROM shake_up_rounds WHERE spend_id = $1`, spend), "the rounds")
					require.Equal(t, left, tokens(t, h, a), "the raiser's tokens")
				}
				return heldRoute{
					idx: b, path: path(h, "pick"), okCode: http.StatusOK,
					body:      map[string]any{"spend_id": spend, "round": 1, "move": 0},
					unchanged: func(t *testing.T) { at(t, 1, 0, 5) },
					changed:   func(t *testing.T) { at(t, 2, 1, 4) },
				}
			},
		},
		{
			name: "shake-up withdraw", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				spender, a, _ := spending(t, h)
				_, body := takeAPeer(t, h, a)
				spend := announce(t, h, spender, body)
				pick(t, h, a, spend, 1)
				return heldRoute{
					idx: a, path: path(h, "withdraw"), okCode: http.StatusOK,
					body:      map[string]any{"spend_id": spend, "round": 1},
					unchanged: func(t *testing.T) { require.Equal(t, 1, picks(h, spend), "the pick") },
					changed:   func(t *testing.T) { require.Zero(t, picks(h, spend), "the pick") },
				}
			},
		},
		{
			// A raised cost, paid: the tokens, the peer taken and its secret granted.
			name: "shake-up commit (pay a raised cost)", players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				spender, a, b := spending(t, h)
				peer, body := takeAPeer(t, h, a)
				spend := announce(t, h, spender, body)
				pick(t, h, b, spend, 1)
				pick(t, h, a, spend, 0)
				at := func(t *testing.T, owner, left int) {
					asset, err := h.q.GetAssetByID(ctx, peer)
					require.NoError(t, err)
					require.Equal(t, h.tg.Players[owner].ID, asset.OwnerID, "the peer")
					require.Equal(t, left, tokens(t, h, spender), "the spender's tokens")
				}
				return heldRoute{
					idx: spender, path: path(h, "commit"), okCode: http.StatusOK,
					body:      map[string]any{"spend_id": spend, "intent": "pay"},
					unchanged: func(t *testing.T) { at(t, a, 4) },
					changed:   func(t *testing.T) { at(t, spender, 3) },
				}
			},
		},
	}
}

// joinTableHeldCase is a newcomer joining a table still in its lobby. Create table, its
// sibling, is exempt (heldSiteExempt): nobody can be connected to a game it has not made.
func joinTableHeldCase() heldRouteCase {
	ctx := context.Background()
	return heldRouteCase{
		name: "tables join", players: 3,
		setup: func(t *testing.T, h *planLifecycle) heldRoute {
			require.NoError(t, h.q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
				ID: h.tg.Game.ID, Phase: model.PhaseLobby,
			}))
			h.jumpToRow(0) // a lobby's row: the join's line is unanchored
			acct, err := h.q.CreateAccount(ctx, dbgen.CreateAccountParams{
				Username: "joiner-" + randSuffix(), PasswordHash: "x",
			})
			require.NoError(t, err)
			seated := func(t *testing.T, n int) {
				require.Equal(t, n, h.count(`SELECT count(*) FROM players WHERE game_id = $1 AND account_id = $2`,
					h.tg.Game.ID, acct.ID), "the seat")
				require.Len(t, h.logBodies("lobby.joined"), n, "the join's line")
			}
			return heldRoute{
				idx: h.addSession(acct.ID), path: "/api/tables/join", okCode: http.StatusCreated,
				body:      map[string]any{"join_code": h.tg.Game.JoinCode},
				unchanged: func(t *testing.T) { seated(t, 0) },
				changed:   func(t *testing.T) { seated(t, 1) },
			}
		},
	}
}
