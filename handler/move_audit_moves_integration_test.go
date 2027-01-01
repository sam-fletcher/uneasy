//go:build integration

package handler

// move_audit_moves_integration_test.go — the audit's table: every write move that changes
// a game, the phases it is open in, and how to set each one up so that it would land.
// move_audit_integration_test.go says what the fields mean.

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

func auditedMoves() []auditedMove {
	var moves []auditedMove
	for _, group := range [][]auditedMove{
		lobbyAndPrologueMoves(), turnMoves(), sceneMoves(), assetAndRecordMoves(),
		shakeUpMoves(), rollMoves(), warMoves(), planMoves(),
	} {
		moves = append(moves, group...)
	}
	return moves
}

// ── Setup helpers ────────────────────────────────────────────────────────────

func gameRoute(h *planLifecycle, suffix string) string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/" + suffix
}

func assetRoute(assetID int64, suffix string) string {
	return "/api/assets/" + strconv.FormatInt(assetID, 10) + suffix
}

func auditExec(t *testing.T, h *planLifecycle, sql string, args ...any) {
	t.Helper()
	_, err := h.pool.Exec(context.Background(), sql, args...)
	require.NoError(t, err)
}

// ownAsset is one of the player's assets: their main character, or a peer who isn't.
func ownAsset(t *testing.T, h *planLifecycle, seat int, mainCharacter bool) int64 {
	t.Helper()
	assets, err := h.q.ListAssetsByOwner(context.Background(), h.tg.Players[seat].ID)
	require.NoError(t, err)
	for _, a := range assets {
		if a.AssetType == model.AssetPeer && a.IsMainCharacter == mainCharacter {
			return a.ID
		}
	}
	require.FailNow(t, "no such peer")
	return 0
}

func noteAsset(t *testing.T, h *planLifecycle, assetID int64) {
	t.Helper()
	_, err := h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
		AssetID: assetID, Position: 1, Text: "a note",
	})
	require.NoError(t, err)
}

func auditPlan(t *testing.T, h *planLifecycle, pt model.PlanType, status model.PlanStatus) dbgen.Plan {
	t.Helper()
	p := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0], pt, model.CategoryPower, h.tg.Game.CurrentRow)
	setAuditPlanStatus(t, h, p.ID, status)
	return p
}

func setAuditPlanStatus(t *testing.T, h *planLifecycle, planID int64, status model.PlanStatus) {
	t.Helper()
	require.NoError(t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
		ID: planID, Status: status,
	}))
}

// ── Lobby and Prologue ───────────────────────────────────────────────────────

func lobbyAndPrologueMoves() []auditedMove {
	closing := func(t *testing.T) *planLifecycle {
		h := newPlanLifecycle(t, 3)
		setPhase(t, h, model.PhasePrologue)
		step := gamepkg.PrologueStepClosing
		require.NoError(t, h.q.SetPrologueRankingStep(context.Background(), dbgen.SetPrologueRankingStepParams{
			ID: h.tg.Game.ID, PrologueRankingStep: &step,
		}))
		return h
	}
	return []auditedMove{
		{route: "POST /api/tables/join", open: lobbyOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			acct, err := gametest.FindOrCreateAccount(context.Background(), h.q, "late-"+randSuffix())
			require.NoError(t, err)
			token := "join-" + randSuffix() + randSuffix()
			_, err = h.q.CreateSession(context.Background(), dbgen.CreateSessionParams{
				Token: token, AccountID: acct.ID,
			})
			require.NoError(t, err)
			h.tokens = append(h.tokens, token)
			setPhase(t, h, model.PhaseLobby)
			return auditTry{
				h: h, seat: 2, path: "/api/tables/join", ok: http.StatusCreated,
				body: map[string]any{"join_code": h.tg.Game.JoinCode},
			}
		}},
		{route: "POST /api/tables/{id}/start-prologue", open: lobbyOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			return auditTry{h: h, path: gameRoute(h, "start-prologue"), ok: http.StatusOK}
		}},
		{route: "POST /api/tables/{id}/tone", open: beforeTheEvent, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			return auditTry{
				h: h, path: gameRoute(h, "tone"), ok: http.StatusCreated,
				body: map[string]any{"topic": "Sharks"},
			}
		}},
		{route: "PUT /api/tables/{id}/tone/{topicId}", open: beforeTheEvent, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			setPhase(t, h, model.PhaseLobby)
			code, body := h.post(0, gameRoute(h, "tone"), map[string]any{"topic": "Sharks"})
			require.Equalf(t, http.StatusCreated, code, "add the topic: %v", body)
			topics, err := h.q.ListToneTopics(context.Background(), h.tg.Game.ID)
			require.NoError(t, err)
			require.NotEmpty(t, topics)
			return auditTry{
				h: h, seat: 1, ok: http.StatusOK,
				path: gameRoute(h, "tone/"+strconv.FormatInt(topics[0].ID, 10)),
				body: map[string]any{"status": "never"},
			}
		}},
		{route: "POST /api/tables/{id}/prologue/choose", open: prologueOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			setPhase(t, h, model.PhasePrologue)
			return auditTry{
				h: h, path: prologueChoosePath(h), ok: http.StatusOK,
				body: hailingClaimBody(hailingTiles()[0], makes()...),
			}
		}},
		{route: "POST /api/tables/{id}/prologue/extra-peer", open: prologueOnly, setup: func(t *testing.T) auditTry {
			h := closing(t)
			return auditTry{
				h: h, path: extraPeerPath(h.tg.Game.ID), ok: http.StatusOK,
				body: map[string]any{"tile_id": "general", "peer_text": "A retainer"},
			}
		}},
		{route: "POST /api/tables/{id}/prologue/closing-ready", open: prologueOnly,
			setup: func(t *testing.T) auditTry {
				h := closing(t)
				return auditTry{
					h: h, path: closingReadyPath(h.tg.Game.ID), ok: http.StatusOK,
					body: map[string]any{"ready": false},
				}
			}},
	}
}

// ── The Main Event's turn ────────────────────────────────────────────────────

func turnMoves() []auditedMove {
	// turn is a fresh table with the focus player's scene over, at step 5.
	turn := func(t *testing.T) *planLifecycle {
		h := newPlanLifecycle(t, 3)
		h.finishTurnScene(0)
		return h
	}
	const noVote = "the table is not voting on how the game ends right now"
	return []auditedMove{
		{route: "POST /api/tables/{id}/prepare-plan", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := turn(t)
			return auditTry{
				h: h, path: gameRoute(h, "prepare-plan"), ok: http.StatusCreated,
				body: map[string]any{
					"plan_type": model.PlanMakeIntroductions, "peer_count": 1, "preparation_notes": "A cousin.",
				},
			}
		}},
		{route: "POST /api/tables/{id}/pass-focus", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := turn(t)
			return auditTry{h: h, path: gameRoute(h, "pass-focus"), ok: http.StatusOK}
		}},
		{route: "POST /api/tables/{id}/refresh-assets", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := turn(t)
			mc := ownAsset(t, h, 0, true)
			require.NoError(t, h.q.SetAssetLeveraged(context.Background(), dbgen.SetAssetLeveragedParams{
				ID: mc, IsLeveraged: true,
			}))
			return auditTry{
				h: h, path: gameRoute(h, "refresh-assets"), ok: http.StatusOK,
				body: map[string]any{"asset_ids": []int64{mc}},
			}
		}},
		{route: "POST /api/tables/{id}/end-scene", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 3)
			startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[0])
			return auditTry{
				h: h, path: gameRoute(h, "end-scene"), ok: http.StatusOK,
				body: map[string]any{"record_line": "They parted."},
			}
		}},
		{route: "POST /api/tables/{id}/endgame", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 3)
			return auditTry{
				h: h, path: gameRoute(h, "endgame"), ok: http.StatusOK,
				body: map[string]any{"mode": EndingModeExplosiveFinale},
			}
		}},
		{route: "POST /api/tables/{id}/ending-vote", open: mainOnly, leans: leftOpenVote, says: noVote,
			setup: func(t *testing.T) auditTry {
				h := newPlanLifecycle(t, 3)
				h.jumpToRow(7)
				vote := func(open bool) {
					require.NoError(t, h.q.SetEndingVoteOpen(context.Background(), dbgen.SetEndingVoteOpenParams{
						ID: h.tg.Game.ID, EndingVoteOpen: open,
					}))
				}
				vote(true)
				return auditTry{
					h: h, path: gameRoute(h, "ending-vote"), ok: http.StatusOK,
					body:   map[string]any{"mode": EndingModeSmoothLanding},
					really: func(model.GamePhase) { vote(false) },
				}
			}},
		{route: "POST /api/tables/{id}/replace-main-character", open: mainOnly,
			setup: func(t *testing.T) auditTry {
				h := newPlanLifecycle(t, 3)
				destroyPlayerAssets(t, h.q, h.tg.Players[0].ID)
				return auditTry{
					h: h, path: gameRoute(h, "replace-main-character"), ok: http.StatusCreated,
					body: map[string]any{"name": "A new heir", "marginalia": []string{"Raised at court"}},
				}
			}},
		{route: "POST /api/late-arrivals/{arrivalId}/arrive", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 3)
			origin := auditPlan(t, h, model.PlanMakeIntroductions, model.PlanResolved)
			arrival, err := h.q.CreateLateArrival(context.Background(), dbgen.CreateLateArrivalParams{
				GameID: h.tg.Game.ID, OriginPlanID: origin.ID, PlayerID: h.tg.Players[0].ID,
				RowNumber: h.tg.Game.CurrentRow, Name: "A traveller",
			})
			require.NoError(t, err)
			return auditTry{
				h: h, ok: http.StatusCreated,
				path: "/api/late-arrivals/" + strconv.FormatInt(arrival.ID, 10) + "/arrive",
				body: map[string]any{"marginalia": "Weathered"},
			}
		}},
	}
}

// ── Scenes ───────────────────────────────────────────────────────────────────

func sceneMoves() []auditedMove {
	body := func(t *testing.T, h *planLifecycle) map[string]any {
		return map[string]any{
			"location_custom": "The quay", "time_elapsed": model.TimeHours,
			"present_peer_ids": []int64{ownAsset(t, h, 0, false), ownAsset(t, h, 1, false)},
			"situation":        "A ship is in.",
		}
	}
	// set is a turn scene the focus player has set, with one of their peers in it.
	set := func(t *testing.T) (h *planLifecycle, sceneRoute string, peerID int64, end func(model.GamePhase)) {
		h = newPlanLifecycle(t, 3)
		peerID = ownAsset(t, h, 0, false)
		code, resp := h.post(0, gameRoute(h, "scenes"), body(t, h))
		require.Equalf(t, http.StatusCreated, code, "set the scene: %v", resp)
		scene, err := h.q.GetActiveScene(context.Background(), h.tg.Game.ID)
		require.NoError(t, err)
		end = func(model.GamePhase) {
			auditExec(t, h, `UPDATE scenes SET ended_at = now() WHERE id = $1 AND ended_at IS NULL`, scene.ID)
		}
		return h, gameRoute(h, "scenes/"+strconv.FormatInt(scene.ID, 10)), peerID, end
	}
	const over = "scene has ended"
	return []auditedMove{
		{route: "POST /api/tables/{id}/scenes", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 3)
			return auditTry{h: h, path: gameRoute(h, "scenes"), ok: http.StatusCreated, body: body(t, h)}
		}},
		{route: "POST /api/tables/{id}/scenes/{sid}/claim-peer", open: mainOnly, leans: leftOpenScene,
			says: over, setup: func(t *testing.T) auditTry {
				h, scene, peer, end := set(t)
				return auditTry{
					h: h, seat: 1, path: scene + "/claim-peer", ok: http.StatusOK,
					body: map[string]any{"peer_asset_id": peer}, really: end,
				}
			}},
		{route: "POST /api/tables/{id}/scenes/{sid}/answer", open: mainOnly, leans: leftOpenScene,
			says: over, setup: func(t *testing.T) auditTry {
				h, scene, _, end := set(t)
				return auditTry{
					h: h, seat: 1, path: scene + "/answer", ok: http.StatusOK,
					body: map[string]any{"answer": answerNothingToAdd, "on": true}, really: end,
				}
			}},
	}
}

// ── Assets, laws, rumors and the public record ───────────────────────────────

func assetAndRecordMoves() []auditedMove {
	// onPeer sets up a move on the first player's ordinary peer.
	onPeer := func(t *testing.T, suffix string, ok int, body map[string]any) (auditTry, int64) {
		h := newPlanLifecycle(t, 2)
		peer := ownAsset(t, h, 0, false)
		return auditTry{h: h, path: assetRoute(peer, suffix), ok: ok, body: body}, peer
	}
	return []auditedMove{
		{route: "PUT /api/assets/{assetId}/", open: untilTheEnd, setup: func(t *testing.T) auditTry {
			a, _ := onPeer(t, "", http.StatusOK, map[string]any{"name": "Renamed"})
			return a
		}},
		{route: "PUT /api/assets/{assetId}/", as: "main character", open: mainOnly,
			setup: func(t *testing.T) auditTry {
				a, _ := onPeer(t, "", http.StatusOK,
					map[string]any{"is_main_character": true, "tear_position": 1})
				noteAsset(t, a.h, ownAsset(t, a.h, 0, true))
				return a
			}},
		{route: "POST /api/assets/{assetId}/marginalia", open: untilTheEnd, setup: func(t *testing.T) auditTry {
			a, _ := onPeer(t, "/marginalia", http.StatusCreated, map[string]any{"text": "Sharp"})
			return a
		}},
		{route: "PUT /api/assets/{assetId}/marginalia/{pos}", open: untilTheEnd,
			setup: func(t *testing.T) auditTry {
				a, peer := onPeer(t, "/marginalia/1", http.StatusOK, map[string]any{"text": "Sharper"})
				noteAsset(t, a.h, peer)
				return a
			}},
		{route: "POST /api/assets/{assetId}/secrets", open: untilTheEnd, setup: func(t *testing.T) auditTry {
			a, _ := onPeer(t, "/secrets", http.StatusCreated, map[string]any{"text": "A forged letter."})
			return a
		}},
		{route: "PUT /api/assets/{assetId}/secrets/{secretId}", open: untilTheEnd,
			setup: func(t *testing.T) auditTry {
				a, peer := onPeer(t, "/secrets", http.StatusOK, map[string]any{"text": "A forged will."})
				code, body := a.h.post(0, a.path, map[string]any{"text": "A forged letter."})
				require.Equalf(t, http.StatusCreated, code, "write the secret: %v", body)
				var secretID int64
				require.NoError(t, a.h.pool.QueryRow(context.Background(),
					`SELECT id FROM secrets WHERE asset_id = $1`, peer).Scan(&secretID))
				a.path += "/" + strconv.FormatInt(secretID, 10)
				return a
			}},
		{route: "PATCH /api/laws/{lawId}", open: untilTheShakeUp, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			law, err := h.q.CreateLaw(context.Background(), dbgen.CreateLawParams{
				GameID: h.tg.Game.ID, Text: "No swords at court.", SignatoryID: &h.tg.Players[0].ID,
				TextAuthorID: &h.tg.Players[0].ID,
			})
			require.NoError(t, err)
			return auditTry{
				h: h, path: "/api/laws/" + strconv.FormatInt(law.ID, 10), ok: http.StatusOK,
				body: map[string]any{"text": "No blades at court."},
			}
		}},
		{route: "PATCH /api/rumors/{rumorId}", open: untilTheShakeUp, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			rumor, err := h.q.CreateRumor(context.Background(), dbgen.CreateRumorParams{
				GameID: h.tg.Game.ID, Text: "The duke is ill.", SourcePlayerID: &h.tg.Players[0].ID,
				AuthorID: &h.tg.Players[0].ID,
			})
			require.NoError(t, err)
			return auditTry{
				h: h, path: "/api/rumors/" + strconv.FormatInt(rumor.ID, 10), ok: http.StatusOK,
				body: map[string]any{"text": "The duke is dying."},
			}
		}},
		{route: "PATCH /api/truths/{truthId}", open: untilTheShakeUp, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 2)
			plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0],
				model.PlanSeekAnswers, model.CategoryKnowledge, 1)
			truth, err := h.q.CreateTruth(context.Background(), dbgen.CreateTruthParams{
				GameID: h.tg.Game.ID, OriginPlanID: plan.ID, Text: "The hold is empty.",
				AuthorID: &h.tg.Players[0].ID,
			})
			require.NoError(t, err)
			return auditTry{
				h: h, path: "/api/truths/" + strconv.FormatInt(truth.ID, 10), ok: http.StatusOK,
				body: map[string]any{"text": "The hold is bare."},
			}
		}},
		// No screen calls this one (docs/work/later/write-routes-no-screen-calls.md).
		{route: "POST /api/tables/{id}/rows/{row}/summary", open: mainAndShakeUp,
			setup: func(t *testing.T) auditTry {
				h := newPlanLifecycle(t, 2)
				return auditTry{
					h: h, path: gameRoute(h, "rows/1/summary"), ok: http.StatusCreated,
					body: map[string]any{"body": "A quiet row."},
					really: func(phase model.GamePhase) {
						if phase == model.PhaseLobby || phase == model.PhasePrologue {
							auditExec(t, h, `DELETE FROM public_record_rows WHERE game_id = $1`, h.tg.Game.ID)
						}
					},
					takes: `SELECT count(*) FROM public_record_rows WHERE game_id = $1`,
				}
			}},
	}
}

// ── The Shake-Up ─────────────────────────────────────────────────────────────

// auditShakeUp is a game whose Main Event has really ended: the first roller's roll is
// open. roller is their seat.
func auditShakeUp(t *testing.T) (h *planLifecycle, roll dbgen.DiceRoll, roller int) {
	t.Helper()
	ctx := context.Background()
	h = newPlanLifecycle(t, 3)
	require.NoError(t, BeginShakeUp(ctx, h.q, h.manager, h.tg.Game.ID))
	roll, err := h.q.GetOpenShakeUpRollByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	for i, p := range h.tg.Players {
		if p.ID == roll.ActorID {
			roller = i
		}
	}
	return h, roll, roller
}

// auditSpending is a Shake-Up at its first spending step, with these tokens by seat. The
// last seat ranks lowest, so it spends first.
func auditSpending(t *testing.T, tokens ...int16) *planLifecycle {
	t.Helper()
	h, roll, _ := auditShakeUp(t)
	h.forceRoll(roll.ID, makeOutcome, 6)
	cat, step := gamepkg.ShakeUpCategoryEsteem, gamepkg.ShakeUpStepSpending
	require.NoError(t, h.q.SetShakeUpStep(context.Background(), dbgen.SetShakeUpStepParams{
		ID: h.tg.Game.ID, ShakeUpCategory: &cat, ShakeUpStep: &step,
	}))
	setShakeUpTokens(t, h.q, h.tg.Game.ID, h.tg.Players, tokens)
	return h
}

func shakeUpMoves() []auditedMove {
	const spendGone = "spend is not open in this table"
	bump := map[string]any{"option_key": gamepkg.ShakeUpOptBumpKnowledge}
	// spent is a spend announced by the last seat; end commits it and abandon drops it.
	spent := func(t *testing.T, tokens ...int16) (
		h *planLifecycle, body map[string]any, end func(model.GamePhase), abandon func(),
	) {
		h = auditSpending(t, tokens...)
		code, resp := h.post(2, gameRoute(h, "shake-up/spend"), bump)
		require.Equalf(t, http.StatusOK, code, "announce: %v", resp)
		spend, err := h.q.GetOpenShakeUpSpend(context.Background(), h.tg.Game.ID)
		require.NoError(t, err)
		end = func(model.GamePhase) {
			auditExec(t, h, `UPDATE shake_up_spends SET committed_at = now()
				WHERE id = $1 AND committed_at IS NULL`, spend.ID)
		}
		abandon = func() {
			auditExec(t, h, `UPDATE shake_up_spends SET committed_at = NULL, abandoned_at = now()
				WHERE id = $1`, spend.ID)
		}
		return h, map[string]any{"spend_id": spend.ID, "round": spend.Round}, end, abandon
	}
	return []auditedMove{
		{route: "POST /api/tables/{id}/shake-up/spend", open: shakeUpOnly, setup: func(t *testing.T) auditTry {
			h := auditSpending(t, 0, 0, 3)
			return auditTry{h: h, seat: 2, path: gameRoute(h, "shake-up/spend"), ok: http.StatusOK, body: bump}
		}},
		{route: "POST /api/tables/{id}/shake-up/pick", open: shakeUpOnly, leans: leftOpenSpend, says: spendGone,
			setup: func(t *testing.T) auditTry {
				h, body, end, abandon := spent(t, 2, 2, 3)
				body["move"] = 1
				return auditTry{
					h: h, seat: 0, path: gameRoute(h, "shake-up/pick"), ok: http.StatusOK,
					body: body, really: end, orElse: abandon,
				}
			}},
		{route: "POST /api/tables/{id}/shake-up/withdraw", open: shakeUpOnly, leans: leftOpenSpend,
			says: spendGone, setup: func(t *testing.T) auditTry {
				h, body, end, abandon := spent(t, 2, 2, 3)
				code, resp := h.post(0, gameRoute(h, "shake-up/pick"),
					map[string]any{"spend_id": body["spend_id"], "round": body["round"], "move": 1})
				require.Equalf(t, http.StatusOK, code, "pick: %v", resp)
				return auditTry{
					h: h, seat: 0, path: gameRoute(h, "shake-up/withdraw"), ok: http.StatusOK,
					body: body, really: end, orElse: abandon,
				}
			}},
		{route: "POST /api/tables/{id}/shake-up/commit", open: shakeUpOnly, leans: leftOpenSpend,
			says: spendGone, setup: func(t *testing.T) auditTry {
				h, body, end, abandon := spent(t, 0, 0, 3)
				return auditTry{
					h: h, seat: 2, path: gameRoute(h, "shake-up/commit"), ok: http.StatusOK,
					body: map[string]any{"spend_id": body["spend_id"]}, really: end, orElse: abandon,
				}
			}},
	}
}

// ── Rolls and reveals ────────────────────────────────────────────────────────

// Each roll route is tried on both kinds of roll: the Main Event's (gateOnly, on a roll at
// the stage the route takes) and the Shake-Up's, which is made at the leverage stage with
// its roller the only participant.
func rollMoves() []auditedMove {
	const (
		notLeverage = "action only allowed in leverage stage"
		notCalling  = "vote can only be called from decide_vote stage"
		notSkipping = "vote can only be skipped from decide_vote stage"
		noBankedDie = "banked dice cannot be spent during the Shake-Up"
	)
	plain := func(action, stage, says string, seat int) auditedMove {
		return auditedMove{
			route: "POST /api/rolls/{rollId}/" + action, open: mainOnly, leans: leftOpenRoll, says: says,
			gateOnly: true, setup: func(t *testing.T) auditTry {
				ctx := context.Background()
				h := newPlanLifecycle(t, 3)
				roll, err := h.q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
					GameID: h.tg.Game.ID, RowNumber: &h.tg.Game.CurrentRow, ActorID: h.tg.Players[0].ID,
					Difficulty: 3, Stage: stage,
				})
				require.NoError(t, err)
				for _, p := range h.tg.Players {
					require.NoError(t, h.q.CreateRollParticipant(ctx, dbgen.CreateRollParticipantParams{
						RollID: roll.ID, PlayerID: p.ID,
					}))
				}
				return auditTry{
					h: h, seat: seat, path: rollPath(roll.ID, action),
					really: func(model.GamePhase) { h.forceRoll(roll.ID, makeOutcome, 6) },
				}
			},
		}
	}
	// onShakeUpRoll is a move on a real Shake-Up roll, from its roller unless seatOff
	// moves it on; body is built once the game is there.
	onShakeUpRoll := func(
		action string, seatOff int, body func(*testing.T, *planLifecycle, int) map[string]any,
	) func(*testing.T) auditTry {
		return func(t *testing.T) auditTry {
			h, roll, roller := auditShakeUp(t)
			a := auditTry{
				h: h, seat: (roller + seatOff) % len(h.tg.Players), path: rollPath(roll.ID, action),
				ok: http.StatusOK,
				really: func(model.GamePhase) {
					auditExec(t, h, `UPDATE dice_rolls SET stage = 'resolved', result = 6, outcome = 'make'
						WHERE id = $1 AND result IS NULL`, roll.ID)
				},
			}
			if body != nil {
				a.body = body(t, h, roller)
			}
			return a
		}
	}
	leverage := func(t *testing.T, h *planLifecycle, roller int) map[string]any {
		return map[string]any{"asset_id": ownAsset(t, h, roller, true)}
	}
	ready := func(*testing.T, *planLifecycle, int) map[string]any { return map[string]any{"is_ready": true} }
	// refusedOnIt is a route a Shake-Up roll never takes, in any phase.
	refusedOnIt := func(action, says string) auditedMove {
		return auditedMove{
			route: "POST /api/rolls/{rollId}/" + action, as: "Shake-Up roll", open: noPhase, says: says,
			setup: func(t *testing.T) auditTry {
				a := onShakeUpRoll(action, 0, nil)(t)
				a.really = nil
				return a
			},
		}
	}
	return []auditedMove{
		plain("leverage", stageLeverage, notLeverage, 0),
		plain("ready", stageLeverage, notLeverage, 0),
		plain("intent", stageLeverage, notLeverage, 1),
		plain("use-banked-die", stageLeverage, notLeverage, 0),
		plain("call-vote", stageDecideVote, notCalling, 0),
		plain("skip-vote", stageDecideVote, notSkipping, 0),
		plain("vote", stageVoting, votesClosedMsg, 0),

		{route: "POST /api/rolls/{rollId}/leverage", as: "Shake-Up roll", open: shakeUpOnly,
			leans: leftOpenRoll, says: notLeverage, setup: onShakeUpRoll("leverage", 0, leverage)},
		{route: "POST /api/rolls/{rollId}/ready", as: "Shake-Up roll", open: shakeUpOnly,
			leans: leftOpenRoll, says: notLeverage, setup: onShakeUpRoll("ready", 0, ready)},
		refusedOnIt("use-banked-die", noBankedDie),
		refusedOnIt("call-vote", notCalling),
		refusedOnIt("skip-vote", notSkipping),
		refusedOnIt("vote", votesClosedMsg),
		// From a player who isn't the roller: the roller is refused, and nobody else is in it.
		{route: "POST /api/rolls/{rollId}/intent", as: "Shake-Up roll", open: noPhase,
			leans: leftOpenRoll, says: notLeverage,
			setup: onShakeUpRoll("intent", 1, func(*testing.T, *planLifecycle, int) map[string]any {
				return map[string]any{"intent": intentAid}
			})},

		{route: "POST /api/reveals/{revealId}/submit", open: mainOnly, leans: leftOpenReveal,
			says: "reveal is already complete", gateOnly: true, setup: func(t *testing.T) auditTry {
				h := newPlanLifecycle(t, 3)
				reveal, err := h.q.CreateSimultaneousReveal(context.Background(),
					dbgen.CreateSimultaneousRevealParams{GameID: h.tg.Game.ID, RevealType: revealTypeMakeWarDelay})
				require.NoError(t, err)
				return auditTry{
					h:    h,
					body: map[string]any{"face": 1},
					path: "/api/reveals/" + strconv.FormatInt(reveal.ID, 10) + "/submit",
					really: func(model.GamePhase) {
						auditExec(t, h, `UPDATE simultaneous_reveals SET is_complete = true WHERE id = $1`, reveal.ID)
					},
				}
			}},
	}
}

// ── Make War's moves on a running war ────────────────────────────────────────

// warsInGame is what noWarYet takes away.
const warsInGame = `SELECT count(*) FROM wars WHERE game_id = $1`

// noWarYet is what the lobby and the Prologue have: only a Make War plan's resolution
// makes a war, and that is the Main Event's.
func noWarYet(t *testing.T, h *planLifecycle) func(model.GamePhase) {
	return func(phase model.GamePhase) {
		if phase == model.PhaseLobby || phase == model.PhasePrologue {
			auditExec(t, h, `DELETE FROM wars WHERE game_id = $1`, h.tg.Game.ID)
		}
	}
}

func warMoves() []auditedMove {
	// held is one of warHeldCases' setups: a war with the move ready to make.
	held := func(name string) func(*testing.T) auditTry {
		return func(t *testing.T) auditTry {
			for _, c := range warHeldCases() {
				if c.name == name {
					h := newPlanLifecycle(t, c.players)
					r := c.setup(t, h)
					return auditTry{
						h: h, seat: r.idx, path: r.path, body: r.body, ok: r.okCode,
						really: noWarYet(t, h), takes: warsInGame,
					}
				}
			}
			require.FailNowf(t, "no such case", "warHeldCases has no %q", name)
			return auditTry{}
		}
	}
	return []auditedMove{
		{route: "POST /api/plans/{planId}/join-war", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 5)
			planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
			outIdx := (prepIdx + 2) % len(h.tg.Players)
			_, marg := h.seedPeerWithMarginalia(outIdx, "Keeper of secrets")
			h.jumpToRow(warRow + 1)
			return auditTry{
				h: h, seat: outIdx, path: warRoute(planID, "join-war"), ok: http.StatusOK,
				body:   joinBody(gamepkg.WarSideDeclarer, breakPay(h.tg.Players[enemyIdx].ID, marg)),
				really: noWarYet(t, h), takes: warsInGame,
			}
		}},
		{route: "POST /api/plans/{planId}/pay-battle-cost", open: mainOnly, setup: func(t *testing.T) auditTry {
			h := newPlanLifecycle(t, 3)
			planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
			_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
			h.jumpToRow(warRow + 1)
			return auditTry{
				h: h, seat: prepIdx, path: warRoute(planID, "pay-battle-cost"), ok: http.StatusOK,
				body: map[string]any{
					"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset", "marginalia_id": marg,
				},
				really: noWarYet(t, h), takes: warsInGame,
			}
		}},
		{route: "POST /api/plans/{planId}/propose-peace", open: mainOnly, setup: held("make_war propose-peace")},
		{route: "POST /api/plans/{planId}/vote-peace", open: mainOnly,
			setup: held("make_war vote-peace (reject)")},
		{route: "POST /api/plans/{planId}/answer-peace", open: mainOnly,
			setup: held("make_war answer-peace (changes)")},
		{route: "POST /api/plans/{planId}/final-peace", open: mainOnly, setup: held("make_war final-peace")},
		{route: "POST /api/plans/{planId}/withdraw-peace", open: mainOnly, setup: held("make_war withdraw-peace")},
		{route: "POST /api/plans/{planId}/take-surrender-asset", open: mainOnly,
			setup: held("make_war take-surrender-asset")},
	}
}

// ── A resolving plan's routes ────────────────────────────────────────────────

// Every one of these refuses a plan that isn't resolving before it reads the request, so
// one ended plan answers for every body the route could be sent.
func planMoves() []auditedMove {
	const notInMainEvent = "game is not in the main event phase"
	// on is a move on a resolving plan of type pt, sent by the first player, who prepared it.
	on := func(pt model.PlanType, route string) auditedMove {
		return auditedMove{
			route: "POST /api/plans/{planId}/" + route, open: mainOnly, leans: leftResolvingPlan,
			says: errPlanNotResolving.Msg, gateOnly: true,
			setup: func(t *testing.T) auditTry {
				h := newPlanLifecycle(t, 3)
				p := auditPlan(t, h, pt, model.PlanResolving)
				auditExec(t, h, `UPDATE plans SET target_player_id = $2 WHERE id = $1`, p.ID, h.tg.Players[1].ID)
				return auditTry{
					h: h, path: planPath(p.ID, route),
					really: func(model.GamePhase) { setAuditPlanStatus(t, h, p.ID, model.PlanResolved) },
					orElse: func() { setAuditPlanStatus(t, h, p.ID, model.PlanCancelled) },
				}
			},
		}
	}
	saying := func(says string, m auditedMove) auditedMove {
		m.says = says
		return m
	}
	readingThePhase := func(m auditedMove) auditedMove {
		m.phaseSays = notInMainEvent
		return m
	}
	// withState is on, for a route only some players may send: state names the first player.
	withState := func(m auditedMove, state func(d *ResolutionData, sender int64)) auditedMove {
		setup := m.setup
		m.setup = func(t *testing.T) auditTry {
			a := setup(t)
			plans, err := a.h.q.ListPlansByGame(context.Background(), a.h.tg.Game.ID)
			require.NoError(t, err)
			require.Len(t, plans, 1)
			data := loadResolutionData(plans[0].ResolutionData)
			state(&data, a.h.tg.Players[0].ID)
			require.NoError(t, saveResolutionData(context.Background(), a.h.q, plans[0].ID, data))
			return a
		}
		return m
	}

	// sending is on, for a move that reads its body before its gate: the plan's status is asked
	// under the lock, after the move's step (move_step.go), so it takes a body to get there.
	sending := func(pt model.PlanType, route string, body func(h *planLifecycle) map[string]any) auditedMove {
		m := on(pt, route)
		setup := m.setup
		m.setup = func(t *testing.T) auditTry {
			a := setup(t)
			a.body = body(a.h)
			return a
		}
		return m
	}
	just := func(body map[string]any) func(*planLifecycle) map[string]any {
		return func(*planLifecycle) map[string]any { return body }
	}

	// resolve is the one that starts a plan, so what it leans on is a pending one.
	resolve := readingThePhase(on(model.PlanChronicleHistories, "resolve"))
	resolve.leans, resolve.says = leftPendingPlan, "plan is not in pending status"
	resolve.setup = func(t *testing.T) auditTry {
		h := newPlanLifecycle(t, 3)
		p := auditPlan(t, h, model.PlanChronicleHistories, model.PlanPending)
		return auditTry{
			h: h, path: planPath(p.ID, "resolve"),
			really: func(model.GamePhase) { setAuditPlanStatus(t, h, p.ID, model.PlanResolved) },
			orElse: func() { setAuditPlanStatus(t, h, p.ID, model.PlanCancelled) },
		}
	}
	// from is on, sent by another player than the one who prepared the plan.
	from := func(seat int, m auditedMove) auditedMove {
		setup := m.setup
		m.setup = func(t *testing.T) auditTry {
			a := setup(t)
			a.seat = seat
			return a
		}
		return m
	}

	moves := []auditedMove{
		resolve,
		readingThePhase(on(model.PlanChronicleHistories, "complete")),
		readingThePhase(on(model.PlanChronicleHistories, "make-choice")),
		readingThePhase(on(model.PlanClandestinelyLiaise, "advance-liaise")),
		on(model.PlanExchangeCourtiers, "reaim"),
		withState(on(model.PlanProposeDecree, "call-roll"), func(d *ResolutionData, sender int64) {
			d.EnsureProposeDecree().SignatoryID = &sender
		}),
		withState(on(model.PlanHostFestivity, "insist-host-mar"), func(d *ResolutionData, sender int64) {
			d.EnsureFestivity().GuestIOUs = []int64{sender}
		}),
		// A demand's own routes are on its plan; the two it grants are on the plan it targets.
		on(model.PlanMakeDemands, "draft-choice"),
		saying("demand is not in resolving status", on(model.PlanMakeDemands, "counter-demand")),
		saying("target plan is not in resolving status", on(model.PlanSeekAnswers, "demand-leverage")),
		// demand-retarget takes a pending plan too.
		saying(mdRetargetResolvedMsg, on(model.PlanSeekAnswers, "demand-retarget")),
		// The preparer may do neither, so these two come from another player.
		from(1, on(model.PlanProposeDecree, "join-council")),
		from(1, on(model.PlanProposeDecree, "decline-council")),
		sending(model.PlanChronicleHistories, "make-step", just(map[string]any{"option": chChoiceEchoPresent})),
		sending(model.PlanClandestinelyLiaise, "redelay-reveal", just(map[string]any{"face": 1})),
		sending(model.PlanHostFestivity, "host-choice", just(map[string]any{"choice": "spread_rumor"})),
		sending(model.PlanSeekAnswers, "reveal-secret", just(map[string]any{"asset_id": 1})),
		sending(model.PlanSeekAnswers, "declare-truth", just(map[string]any{"text": "The wells are salted."})),
		sending(model.PlanSeekAnswers, "ask-question", func(h *planLifecycle) map[string]any {
			return map[string]any{"target_id": h.tg.Players[1].ID, "question": "Who?"}
		}),
		sending(model.PlanSeekAnswers, "answer-question", just(map[string]any{"answer": "The duke."})),
		sending(model.PlanSpreadRumors, "hide-source",
			just(map[string]any{"secret_asset_id": 1, "secret_text": "It was I."})),
	}
	for pt, routes := range map[model.PlanType][]string{
		model.PlanChronicleHistories:  {"cast-roll", "mar-choice"},
		model.PlanClandestinelyLiaise: {"keep-secret", "share-choice"},
		model.PlanExchangeCourtiers:   {"fair-trade", "messy-break", "riposte-break"},
		model.PlanHostFestivity: {
			"guest-roll", "guest-choice", "resolve-host-mar", "challenge-duel",
			"respond-challenge", "end-event",
		},
		model.PlanMakeDemands: {"demand-narrate"},
		model.PlanMakeIntroductions: {
			"finalize-peers", "introductions-arrival", "introductions-mar", "introductions-marginalia",
		},
		model.PlanProposeDecree: {
			"start-debate", "amend-decree", "skip-amend", "set-addendum", "enact-law",
		},
		model.PlanProposeDuel: {"elect-champion", "select-stakes", "bout-declare", "bout-respond"},
		model.PlanSeekAnswers: {
			"seek-cast-roll", "break-resource", "veto-question", "seek-forfeit-step",
		},
		model.PlanSpreadPropaganda: {
			"sp-cast-roll", "sp-decline-counter", "give-peer", "break-self", "create-artifact",
			"sp-forfeit-step",
		},
		model.PlanSpreadRumors: {
			"sr-cast-roll", "sr-counter-rumor", "break-target", "request-take-consent",
			"respond-take-consent", "sr-forfeit-step",
		},
	} {
		for _, route := range routes {
			moves = append(moves, on(pt, route))
		}
	}
	slices.SortFunc(moves, func(a, b auditedMove) int { return strings.Compare(a.route, b.route) })
	return moves
}
