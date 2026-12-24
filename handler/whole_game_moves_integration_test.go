//go:build integration

package handler

// The moves a whole game can try (whole_game_integration_test.go). This is a second copy
// of what the page offers, not of the rules: each entry is a route and a body shape, with
// ids taken from what the server reports, and the server refuses what is not legal. Moves
// are picked by the row state's kind, so that a freeze (#537: the faces the table waits
// on never asked for) is not walked round by sending a move nobody was offered. Inside a
// resolving plan, all of that plan's own routes are offered.
//
// Moves a named player can usually do without are left out: joining a war, proposing
// peace in place of paying, challenging to a duel, electing a champion, using a banked
// die, claiming a scene peer. A game that can only go on through one of them is reported
// as stuck.

import (
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

type wgMove struct {
	method, path string
	body         any
}

type obj = map[string]any

func post(path string, body any) wgMove { return wgMove{http.MethodPost, path, body} }

const wgText = "So it was said."

var wgNotes = []string{wgText}

// shuffled puts moves in a random order.
func (g *wholeGame) shuffled(moves []wgMove) []wgMove {
	g.rng.Shuffle(len(moves), func(i, j int) { moves[i], moves[j] = moves[j], moves[i] })
	return moves
}

func (g *wholeGame) chance(p float64) bool { return g.rng.Float64() < p }

// ── What is on the board ─────────────────────────────────────────────────────

// live lists the assets still standing that keep answers for.
func (g *wholeGame) live(keep func(wgAsset) bool) []int64 {
	var ids []int64
	for _, a := range g.assets {
		if !a.IsDestroyed && keep(a) {
			ids = append(ids, a.ID)
		}
	}
	g.rng.Shuffle(len(ids), func(i, j int) { ids[i], ids[j] = ids[j], ids[i] })
	return ids
}

func (g *wholeGame) all() []int64 { return g.live(func(wgAsset) bool { return true }) }

func (g *wholeGame) owned(by int64, kinds ...model.AssetType) []int64 {
	return g.live(func(a wgAsset) bool {
		return a.OwnerID == by && (len(kinds) == 0 || slices.Contains(kinds, a.AssetType))
	})
}

func (g *wholeGame) unleveraged(by int64) []int64 {
	return g.live(func(a wgAsset) bool { return a.OwnerID == by && !a.IsLeveraged })
}

type wgMark struct{ asset, id int64 }

// marks lists the untorn marginalia of the standing assets among ids.
func (g *wholeGame) marks(ids []int64) []wgMark {
	var out []wgMark
	for _, a := range g.assets {
		if !slices.Contains(ids, a.ID) {
			continue
		}
		for _, m := range a.Marginalia {
			if !m.IsTorn {
				out = append(out, wgMark{a.ID, m.ID})
			}
		}
	}
	g.rng.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	return out
}

func (g *wholeGame) others(me int64) []int64 {
	var ids []int64
	for _, p := range g.tg.Players {
		if p.ID != me {
			ids = append(ids, p.ID)
		}
	}
	g.rng.Shuffle(len(ids), func(i, j int) { ids[i], ids[j] = ids[j], ids[i] })
	return ids
}

func (g *wholeGame) everyone() []int64 { return g.others(0) }

// some is between lo and hi of ids, as many as there are.
func (g *wholeGame) some(ids []int64, lo, hi int) []int64 {
	n := min(len(ids), lo+g.rng.IntN(hi-lo+1))
	picked := slices.Clone(ids)
	g.rng.Shuffle(len(picked), func(i, j int) { picked[i], picked[j] = picked[j], picked[i] })
	return append([]int64{}, picked[:n]...)
}

// ── Whose turn it is ─────────────────────────────────────────────────────────

// candidates lists what me may try now, best first.
func (g *wholeGame) candidates(me int64) []wgMove {
	if g.game.Phase == model.PhaseShakeUp {
		return g.shakeUpMoves(me)
	}
	switch g.row.Kind {
	case model.RowStateSceneSetting:
		return []wgMove{post(g.table("/scenes"), obj{
			"situation": wgText, "location_custom": "The Orangery",
			"time_elapsed": model.TimeDays, "present_peer_ids": []int64{},
		})}
	case model.RowStateSceneActive:
		return []wgMove{post(g.table("/end-scene"), obj{"record_line": wgText})}
	case model.RowStatePostSceneAction:
		return g.turnMoves(me)
	case model.RowStatePlanPending:
		return []wgMove{post(fmt.Sprintf("/api/plans/%d/resolve", *g.row.PlanID), nil)}
	case model.RowStateAwaitDiceRoll:
		return g.rollMoves(me, *g.row.RollID)
	case model.RowStateAwaitDelayReveal:
		return g.revealMoves()
	case model.RowStateAwaitBattleCost:
		return g.battleMoves(me)
	case model.RowStateAwaitSurrenderClaim:
		return g.claimMoves(me)
	case model.RowStateAwaitEndgameVote:
		return []wgMove{post(g.table("/ending-vote"), obj{"mode": g.ending})}
	case model.RowStateAwaitMainCharacterChoice:
		return g.successorMoves(me)
	case model.RowStateAwaitLateArrival:
		return []wgMove{post(arrivePath(g.row.LateArrival.ID), obj{"marginalia": wgText})}
	case model.RowStatePlanResolving, model.RowStateAwaitDemandCounter, model.RowStateAwaitDemandDraftPick,
		model.RowStateAwaitDemandLeverage, model.RowStateAwaitDemandRetarget, model.RowStateAwaitPlanReAim,
		model.RowStateAwaitFestivityGuestTurn, model.RowStateAwaitFestivityChallengeResponse,
		model.RowStateAwaitDuelStaking, model.RowStateAwaitDuelBout, model.RowStateAwaitTakeConsent,
		model.RowStateAwaitQuestionAnswer, model.RowStateLiaiseResolving, model.RowStateAwaitCourtierResponse,
		model.RowStateAwaitIntroductionsMarginalia, model.RowStateAwaitCounterPropaganda,
		model.RowStateAwaitChronicleChoices:
		return g.planMoves(me, g.plan(*g.row.PlanID))
	default:
		g.fail("unknown row-state kind", string(g.row.Kind))
		return nil
	}
}

func (g *wholeGame) plan(id int64) dbgen.Plan {
	i := slices.IndexFunc(g.plans, func(p dbgen.Plan) bool { return p.ID == id })
	if i < 0 {
		g.fail("the row state names a plan the table does not list", strconv.FormatInt(id, 10))
	}
	return g.plans[i]
}

// turnMoves is the step after a scene: prepare a plan, refresh, or pass. Plans the game
// has not prepared come first, and on a turn after a resolved plan the two delay-reveal
// plans not yet prepared there come before those.
func (g *wholeGame) turnMoves(me int64) []wgMove {
	following := resolvedOnRow(g.plans, int64(g.game.CurrentRow), 0)
	var first, fresh, rest []model.PlanType
	for _, i := range g.rng.Perm(len(wgPlanTypes)) {
		switch pt := wgPlanTypes[i]; {
		case following && isDelayRevealPlanType(pt) && !g.after[pt]:
			first = append(first, pt)
		case !g.mine[pt]:
			fresh = append(fresh, pt)
		default:
			rest = append(rest, pt)
		}
	}
	var prepare []wgMove
	for _, pt := range slices.Concat(first, fresh, rest) {
		moves := g.shuffled(g.preparations(me, pt))
		prepare = append(prepare, moves[:min(len(moves), 6)]...)
	}
	leveraged := g.live(func(a wgAsset) bool { return a.OwnerID == me && a.IsLeveraged })
	var refresh []wgMove
	for n := min(len(leveraged), 4); n >= 0; n-- {
		ids := append([]int64{}, leveraged[:n]...)
		refresh = append(refresh, post(g.table("/refresh-assets"), obj{"asset_ids": ids}))
	}
	pass := post(g.table("/pass-focus"), nil)
	if len(leveraged) > 0 && g.chance(0.3) {
		return append(append(refresh, prepare...), pass)
	}
	return append(append(prepare, refresh...), pass)
}

// preparations is the ways me might aim a plan of type pt.
func (g *wholeGame) preparations(me int64, pt model.PlanType) []wgMove {
	var out []wgMove
	add := func(extra obj) {
		body := obj{"plan_type": pt, "preparation_notes": wgText}
		maps.Copy(body, extra)
		out = append(out, post(g.table("/prepare-plan"), body))
	}
	switch pt {
	case model.PlanMakeIntroductions:
		add(obj{"peer_count": 1 + g.rng.IntN(4)})
	case model.PlanExchangeCourtiers:
		for _, them := range g.others(me) {
			for _, peer := range g.owned(them, model.AssetPeer) {
				add(obj{"target_player_id": them, "target_asset_id": peer})
			}
		}
	case model.PlanSpreadRumors:
		for _, a := range g.all() {
			extra := obj{"target_asset_id": a}
			if mine := g.owned(me); len(mine) > 0 && g.chance(0.2) {
				extra["secret_asset_id"] = mine[0]
			}
			add(extra)
		}
	case model.PlanProposeDuel:
		for _, them := range g.others(me) {
			add(obj{"target_player_id": them, "duel_type": []string{"arms", "wits"}[g.rng.IntN(2)]})
		}
	case model.PlanMakeWar:
		add(obj{"enemy_player_ids": g.some(g.others(me), 1, 4)})
		add(obj{"enemy_player_ids": g.some(g.others(me), 1, 1)})
	case model.PlanClandestinelyLiaise:
		for _, them := range g.others(me) {
			for _, a := range g.owned(me, model.AssetPeer) {
				for _, b := range g.owned(them, model.AssetPeer) {
					add(obj{"target_player_id": them, "preparer_peer_id": a, "partner_peer_id": b})
				}
			}
		}
	case model.PlanMakeDemands:
		for _, p := range g.plans {
			if p.Status == model.PlanPending {
				add(obj{"target_plan_id": p.ID})
			}
		}
	default:
		add(nil)
	}
	return out
}

// ── Dice and reveals ─────────────────────────────────────────────────────────

func (g *wholeGame) rollMoves(me, rollID int64) []wgMove {
	var roll struct {
		Roll dbgen.DiceRoll `json:"roll"`
	}
	g.read(g.seat(me), fmt.Sprintf("/api/rolls/%d", rollID), &roll)
	at := func(action string) string { return fmt.Sprintf("/api/rolls/%d/%s", rollID, action) }
	ready := post(at("ready"), obj{"is_ready": true})

	// A Make Demands winner settles their part of the target's roll before readying.
	var moves []wgMove
	if roll.Roll.PlanID != nil {
		moves = g.demandMoves(g.plan(*roll.Roll.PlanID))
	}
	switch roll.Roll.Stage {
	case stageDecideVote:
		if g.chance(0.2) {
			moves = append(moves, post(at("call-vote"), nil))
		}
		return append(moves, post(at("skip-vote"), nil), post(at("call-vote"), nil))
	case stageVoting:
		return append(moves, post(at("vote"), obj{"vote": []int{1, -1}[g.rng.IntN(2)]}))
	default:
		if g.chance(0.15) {
			side := []string{intentAid, intentInterfere}[g.rng.IntN(2)]
			moves = append(moves, post(at("intent"), obj{"intent": side}))
		}
		if mine := g.unleveraged(me); len(mine) > 0 && g.chance(0.35) {
			moves = append(moves, post(at("leverage"), obj{"asset_id": mine[0]}))
		}
		return append(moves, ready)
	}
}

func (g *wholeGame) revealMoves() []wgMove {
	p := g.plan(*g.row.PlanID)
	id := gamepkg.LoadMakeWarData(p.ResolutionData).DelayRevealID
	if p.PlanType == model.PlanClandestinelyLiaise {
		id = gamepkg.LoadLiaiseData(p.ResolutionData).DelayRevealID
	}
	if id == nil {
		g.fail("an open delay reveal with no reveal", "")
	}
	return []wgMove{post(fmt.Sprintf("/api/reveals/%d/submit", *id), obj{"face": 1 + g.rng.IntN(6)})}
}

// ── War ──────────────────────────────────────────────────────────────────────

type wgWar struct {
	OriginPlanID int64 `json:"origin_plan_id"`
	Outstanding  []struct {
		PayerID    int64 `json:"payer_id"`
		OpponentID int64 `json:"opponent_id"`
	} `json:"outstanding_costs"`
	Claims []struct {
		SurrenderedID int64 `json:"surrendered_id"`
		ClaimantID    int64 `json:"claimant_id"`
	} `json:"open_claims"`
}

func (g *wholeGame) wars(me int64) []wgWar {
	var out struct {
		Wars []wgWar `json:"wars"`
	}
	g.read(g.seat(me), g.table("/wars"), &out)
	return out.Wars
}

// battleMoves pays, mostly without surrendering. A payment that destroys the payer's
// last asset has to be a surrender, so both are always offered.
func (g *wholeGame) battleMoves(me int64) []wgMove {
	var moves, otherwise []wgMove
	surrender := g.chance(0.15)
	for _, war := range g.wars(me) {
		path := fmt.Sprintf("/api/plans/%d/pay-battle-cost", war.OriginPlanID)
		for _, owed := range war.Outstanding {
			if owed.PayerID != me {
				continue
			}
			pay := func(extra obj) {
				body := obj{"opponent_id": owed.OpponentID, "surrender": surrender}
				maps.Copy(body, extra)
				moves = append(moves, post(path, body))
				body = maps.Clone(body)
				body["surrender"] = !surrender
				otherwise = append(otherwise, post(path, body))
			}
			for _, m := range g.marks(g.owned(me)) {
				pay(obj{"choice": "break_asset", "marginalia_id": m.id})
			}
			if two := g.unleveraged(me); len(two) >= 2 {
				pay(obj{"choice": "leverage_two", "asset_id_1": two[0], "asset_id_2": two[1]})
			}
		}
	}
	return append(g.shuffled(moves), g.shuffled(otherwise)...)
}

func (g *wholeGame) claimMoves(me int64) []wgMove {
	var moves []wgMove
	for _, war := range g.wars(me) {
		for _, c := range war.Claims {
			if c.ClaimantID != me {
				continue
			}
			for _, a := range g.owned(c.SurrenderedID) {
				moves = append(moves, post(fmt.Sprintf("/api/plans/%d/take-surrender-asset", war.OriginPlanID),
					obj{"surrendered_id": c.SurrenderedID, "asset_id": a}))
			}
		}
	}
	return g.shuffled(moves)
}

func (g *wholeGame) successorMoves(me int64) []wgMove {
	var moves []wgMove
	for _, peer := range g.owned(me, model.AssetPeer) {
		path := fmt.Sprintf("/api/assets/%d/", peer)
		moves = append(moves, wgMove{http.MethodPut, path, obj{"is_main_character": true}})
	}
	return append(g.shuffled(moves), post(g.table("/replace-main-character"),
		obj{"name": "A successor", "marginalia": wgNotes}))
}

// ── Plans ────────────────────────────────────────────────────────────────────

// demandMoves are a Make Demands winner's two calls on the plan they demanded.
func (g *wholeGame) demandMoves(p dbgen.Plan) []wgMove {
	if !slices.ContainsFunc(g.plans, func(d dbgen.Plan) bool {
		return d.PlanType == model.PlanMakeDemands && d.TargetedPlanID != nil && *d.TargetedPlanID == p.ID
	}) {
		return nil
	}
	at := func(route string) string { return fmt.Sprintf("/api/plans/%d/%s", p.ID, route) }
	// The page takes each call's control away once it is made; the server still answers
	// a repeat with 200, so offering it again would go round.
	rd := gamepkg.LoadResolutionData(p.ResolutionData)
	var moves []wgMove
	if !rd.DemandLeverageFinalized {
		moves = append(moves,
			post(at("demand-leverage"), obj{"asset_ids": g.some(g.unleveraged(p.PreparerID), 0, 2)}))
	}
	if rd.DemandRetargetFinalized {
		return moves
	}
	if g.chance(0.5) {
		for _, them := range g.others(p.PreparerID) {
			for _, a := range g.some(g.owned(them), 0, 3) {
				moves = append(moves, post(at("demand-retarget"),
					obj{"target_player_id": them, "target_asset_id": a, "partner_peer_id": a}))
			}
		}
	}
	return append(moves, post(at("demand-retarget"), obj{"keep": true}))
}

// choiceMoves offers make and mar picks from pool: each alone, and a few of every size.
func (g *wholeGame) choiceMoves(planID int64, pool []string) []wgMove {
	path := fmt.Sprintf("/api/plans/%d/make-choice", planID)
	var moves []wgMove
	for _, result := range []string{makeOutcome, marOutcome} {
		moves = append(moves, post(path, obj{"result": result, "choices": []string{}}))
		for _, option := range pool {
			moves = append(moves, post(path, obj{"result": result, "choices": []string{option}}))
		}
		for size := 2; size <= 6 && len(pool) > 0; size++ {
			picks := make([]string, size)
			for i := range picks {
				picks[i] = pool[g.rng.IntN(len(pool))]
			}
			moves = append(moves, post(path, obj{"result": result, "choices": picks}))
		}
	}
	return moves
}

// planMoves is every step of a resolving plan: its re-aim if one is owed, then its own
// routes and its picks in any order, then whatever closes it. A step of the preparer's
// may be me's to take in their place (a Make Demands winner), so it names the
// preparer's things, not mine.
func (g *wholeGame) planMoves(me int64, p dbgen.Plan) []wgMove {
	at := func(route string) string { return fmt.Sprintf("/api/plans/%d/%s", p.ID, route) }
	rd := gamepkg.LoadResolutionData(p.ResolutionData)
	if rd.ReAim != nil && rd.ReAim.Owed {
		var reaim struct {
			Options []ReAimOption `json:"options"`
		}
		g.read(g.seat(me), at("reaim"), &reaim)
		var moves []wgMove
		for _, o := range reaim.Options {
			moves = append(moves, post(at("reaim"), o))
		}
		return g.shuffled(moves)
	}

	var steps, closing []wgMove
	step := func(route string, body any) { steps = append(steps, post(at(route), body)) }
	var pool []string
	switch p.PlanType {
	case model.PlanMakeDemands:
		step("demand-narrate", obj{"narration": wgText})
		for _, option := range []string{
			gamepkg.DemandOptionControlLeverage, gamepkg.DemandOptionKeepOrChangeTarget,
			gamepkg.DemandOptionKeepAssets, gamepkg.DemandOptionPerformSteps,
		} {
			step("draft-choice", obj{"option": option})
		}
		step("counter-demand", obj{"target_plan_id": nil})
	case model.PlanProposeDecree:
		step("start-debate", obj{"text": wgText})
		if mine := g.unleveraged(me); len(mine) > 0 && g.chance(0.6) {
			step("join-council", obj{"asset_ids": mine[:1]})
		}
		step("decline-council", nil)
		step("call-roll", nil)
		step("amend-decree", obj{"text": wgText})
		step("skip-amend", nil)
		step("set-addendum", obj{"addendum": wgText, "connector": []string{"and", "but"}[g.rng.IntN(2)]})
		step("enact-law", obj{"resource_name": "A new office", "resource_marginalia": wgNotes})
	case model.PlanExchangeCourtiers:
		for _, a := range g.owned(p.PreparerID, model.AssetPeer) {
			step("fair-trade", obj{"action": "offer", "offered_asset_id": a})
		}
		offered := obj{}
		if ec := rd.ExchangeCourtiers; ec != nil && ec.FairTradeAssetID != nil {
			offered["offered_asset_id"] = *ec.FairTradeAssetID
		}
		for _, action := range []string{"accept", "decline"} {
			body := maps.Clone(offered)
			body["action"] = action
			step("fair-trade", body)
		}
		for _, m := range g.marks(g.all()) {
			step("messy-break", obj{"marginalia_id": m.id})
			step("riposte-break", obj{"marginalia_id": m.id})
		}
		step("riposte-break", obj{"action": "skip"})
		pool = []string{"messy", "legal", "conspiracy", "fair_trade", "riposte", "forfeit"}
	case model.PlanMakeIntroductions:
		g.introductionSteps(p, rd, step)
	case model.PlanSeekAnswers:
		step("seek-cast-roll", obj{"research": wgText, "learned": wgText})
		for _, m := range g.marks(g.all()) {
			step("break-resource", obj{"asset_id": m.asset, "marginalia_id": m.id})
		}
		for _, a := range g.all() {
			step("reveal-secret", obj{"asset_id": a})
		}
		step("declare-truth", obj{"text": wgText})
		for _, them := range g.others(p.PreparerID) {
			step("ask-question", obj{"target_id": them, "question": "What did you see?"})
		}
		step("veto-question", nil)
		step("answer-question", obj{"answer": wgText})
		for _, s := range []string{saStepBreakResource, saStepRevealSecret, saStepMarPenalty} {
			step("seek-forfeit-step", obj{"step": s})
		}
		pool = []string{saStepBreakResource, saStepRevealSecret, "declare_truth", "ask_question"}
	case model.PlanChronicleHistories:
		g.chronicleSteps(me, step)
	case model.PlanClandestinelyLiaise:
		g.liaiseSteps(rd, step)
	case model.PlanSpreadPropaganda:
		step("sp-cast-roll", obj{"narration": wgText})
		step("create-artifact", obj{"narration": wgText, "name": "A new custom", "marginalia": wgNotes})
		for _, a := range g.owned(p.PreparerID, model.AssetPeer) {
			step("give-peer", obj{"peer_asset_id": a, "to_player_id": g.others(p.PreparerID)[0]})
		}
		for _, m := range g.marks(g.owned(p.PreparerID)) {
			step("break-self", obj{"asset_id": m.asset, "marginalia_id": m.id})
		}
		for _, a := range g.owned(p.PreparerID) {
			step("break-self", obj{"asset_id": a, "marginalia_id": 0})
		}
		step("sp-forfeit-step", obj{"step": spOptGivePeer})
		step("sp-forfeit-step", obj{"step": spOptBreakSelf})
		step("sp-decline-counter", nil)
		pool = []string{spOptGivePeer, spOptLayLow, spOptBreakSelf, spOptCounterProp, "create_artifact"}
	case model.PlanSpreadRumors:
		pool = g.rumorSteps(p, rd, step)
	case model.PlanProposeDuel:
		steps = append(steps, g.duelSteps(me, p)...)
	case model.PlanHostFestivity:
		g.festivitySteps(me, p, rd, step)
		closing = append(closing, post(at("end-event"), nil))
	}
	steps = append(steps, g.demandMoves(p)...)
	steps = append(steps, g.choiceMoves(p.ID, pool)...)
	closing = append(closing, post(at("complete"), nil))
	return append(g.shuffled(steps), closing...)
}

type wgStep func(route string, body any)

func (g *wholeGame) introductionSteps(p dbgen.Plan, rd ResolutionData, step wgStep) {
	mi := rd.MakeIntroductions
	if mi == nil {
		return
	}
	names := make([]string, mi.PeerCount)
	for i := range names {
		names[i] = fmt.Sprintf("Newcomer %d", i+1)
	}
	step("finalize-peers", obj{"names": names})
	for _, d := range mi.Drafts {
		step("introductions-arrival", obj{"draft_id": d.ID, "name": d.Name, "marginalia": wgText})
		step("introductions-marginalia", obj{"draft_id": d.ID, "text": wgText})
		for _, outcome := range []string{"other_retinue", "broken_arrival", "delayed", "broken_journey"} {
			step("introductions-mar", obj{
				"draft_id": d.ID, "outcome": outcome, "target_player_id": g.others(p.PreparerID)[0],
				"text": wgText, "journey_text": wgText,
			})
		}
	}
}

func (g *wholeGame) chronicleSteps(me int64, step wgStep) {
	artifacts := g.live(func(a wgAsset) bool { return a.AssetType == model.AssetArtifact })
	step("cast-roll", obj{"artifact_ids": g.some(artifacts, 0, 3), "scene": wgText})
	marks := g.marks(artifacts)
	for _, option := range []string{"echo_present", "total_control"} {
		step("make-step", obj{"option": option, "narration": wgText})
		step("mar-choice", obj{"choice": option})
	}
	for _, a := range g.some(artifacts, 0, 3) {
		step("make-step", obj{"option": chChoiceInvokeAnother, "asset_id": a})
		step("mar-choice", obj{"choice": chChoiceInvokeAnother, "asset_id": a})
	}
	for _, m := range marks[:min(len(marks), 4)] {
		step("make-step", obj{"option": chChoiceBreakArtifact, "asset_id": m.asset, "marginalia_id": m.id})
		step("mar-choice", obj{"choice": chChoiceBreakArtifact, "asset_id": m.asset, "marginalia_id": m.id})
	}
}

func (g *wholeGame) liaiseSteps(rd ResolutionData, step wgStep) {
	if rd.Liaise == nil {
		return
	}
	switch rd.Liaise.Phase {
	case gamepkg.LiaisePhaseTogetherAtLast:
		step("advance-liaise", nil)
	case gamepkg.LiaisePhaseSecretsWeKeep:
		for _, a := range g.all() {
			step("keep-secret", obj{"asset_id": a, "text": wgText})
		}
	case gamepkg.LiaisePhaseThingsWeShare:
		for _, a := range g.some(g.all(), 6, 12) {
			for _, choice := range []string{"look_at_secret", "take_gift", "leverage_partner"} {
				step("share-choice", obj{"choice": choice, "target_asset_id": a})
			}
		}
		for _, m := range g.marks(g.all()) {
			for _, choice := range []string{"update_peer", "break_peer"} {
				step("share-choice", obj{
					"choice": choice, "target_asset_id": m.asset, "target_marginalia_id": m.id,
					"update_text": wgText,
				})
			}
		}
	case gamepkg.LiaisePhaseWhenWillISeeYouAgain:
		// 0 is "not again"; a new meeting every time would keep the liaison going for ever.
		face := 0
		if g.chance(0.3) {
			face = 1 + g.rng.IntN(6)
		}
		step("redelay-reveal", obj{"face": face})
	}
}

// rumorSteps adds Spread Rumors' steps and returns its pick pool.
func (g *wholeGame) rumorSteps(p dbgen.Plan, rd ResolutionData, step wgStep) []string {
	step("sr-cast-roll", obj{"rumor": wgText, "how": "In the market."})
	step("sr-counter-rumor", obj{"text": wgText})
	for _, m := range g.marks(g.all()) {
		step("break-target", obj{"marginalia_id": m.id})
	}
	for _, a := range g.all() {
		step("hide-source", obj{"secret_asset_id": a})
	}
	for _, a := range g.some(g.all(), 3, 6) {
		for _, result := range []string{makeOutcome, marOutcome} {
			step("request-take-consent", obj{
				"result": result, "choices": []string{"take_asset"}, "take_asset_ids": []int64{a},
			})
		}
	}
	if sr := rd.SpreadRumors; sr != nil && sr.PendingTakeConsent != nil {
		for _, agree := range []bool{true, false} {
			step("respond-take-consent", obj{"agree": agree, "asset_ids": sr.PendingTakeConsent.AssetIDs})
		}
	}
	step("sr-forfeit-step", obj{"step": srOptBreakTarget})
	step("sr-forfeit-step", obj{"step": srOptHideSource})
	return []string{srOptBreakTarget, srOptHideSource, "leverage_target", "reveal_source"}
}

func (g *wholeGame) duelSteps(me int64, p dbgen.Plan) []wgMove {
	at := func(route string) string { return fmt.Sprintf("/api/plans/%d/%s", p.ID, route) }
	var state struct {
		Stakes []dbgen.DuelStakedAsset `json:"stakes"`
	}
	g.read(g.seat(me), at("duel-state"), &state)
	var moves []wgMove
	mine := g.owned(me) // a leveraged asset may be staked (RULINGS, Propose Duel)
	for n := g.rng.IntN(3) + 1; n > 0; n-- {
		moves = append(moves, post(at("select-stakes"), obj{"asset_ids": mine[:min(n, len(mine))]}))
	}
	staked := map[int64][]string{}
	for _, s := range state.Stakes {
		staked[s.PlayerID] = append(staked[s.PlayerID], strconv.FormatInt(s.AssetID, 10))
		for _, declaration := range []string{"high", "low"} {
			moves = append(moves, post(at("bout-declare"), obj{"stake_id": s.ID, "declaration": declaration}))
		}
		moves = append(moves, post(at("bout-respond"), obj{"stake_id": s.ID}))
	}
	// A claim names the loser's stakes exactly, or spares them.
	for _, result := range []string{makeOutcome, marOutcome} {
		for _, loser := range g.everyone() {
			for set := 1; set < 1<<min(len(staked[loser]), 5); set++ {
				var claim []string
				for i := range 5 {
					if set&(1<<i) != 0 {
						claim = append(claim, staked[loser][i])
					}
				}
				moves = append(moves, post(at("make-choice"), obj{"result": result, "choices": claim}))
			}
		}
		moves = append(moves, post(at("make-choice"), obj{"result": result, "choices": []string{"spare"}}))
	}
	return moves
}

func (g *wholeGame) festivitySteps(me int64, p dbgen.Plan, rd ResolutionData, step wgStep) {
	if g.chance(0.85) {
		step("guest-roll", obj{"action": hfActionRoll})
	} else {
		step("guest-roll", obj{"action": hfActionOptOut})
	}
	peers := g.owned(me, model.AssetPeer)
	mine := g.marks(g.owned(me))
	choice := func(extra obj) obj {
		body := obj{"rumor_text": wgText, "peer_name": "A guest", "peer_marginalia": wgNotes}
		maps.Copy(body, extra)
		return body
	}
	for _, option := range []string{
		gamepkg.FestivityMakeSpreadRumor, gamepkg.FestivityMakeIntroducePeer,
		gamepkg.FestivityMarRumorAboutYou, gamepkg.FestivityMarAcceptDuels,
	} {
		step("guest-choice", choice(obj{"choice": option}))
		step("host-choice", choice(obj{"choice": option}))
	}
	var centred []obj
	if hf := rd.Festivity; hf != nil {
		for _, a := range hf.CenteredAssetIDs {
			centred = append(centred, obj{"choice": gamepkg.FestivityMakeTakeCenterPeer, "asset_id": a})
		}
		for _, d := range hf.CenteredDrafts {
			centred = append(centred, obj{"choice": gamepkg.FestivityMakeTakeCenterPeer, "draft_id": d.ID})
		}
	}
	for _, body := range centred {
		step("guest-choice", body)
		step("host-choice", body)
	}
	for _, peer := range peers {
		step("guest-choice", obj{"choice": gamepkg.FestivityMarDisagreement, "asset_id": peer})
	}
	for _, m := range mine {
		step("guest-choice", obj{"choice": gamepkg.FestivityMarBreakSelf, "marginalia_id": m.id})
	}
	step("insist-host-mar", nil)
	if rd.Festivity == nil {
		return
	}
	peers, mine = g.owned(p.PreparerID, model.AssetPeer), g.marks(g.owned(p.PreparerID))
	for _, insister := range rd.Festivity.UnchosenHostMars {
		settle := func(extra obj) {
			body := choice(extra)
			body["insister_id"] = insister
			step("resolve-host-mar", body)
		}
		settle(obj{"mar_option": gamepkg.FestivityMarRumorAboutYou})
		settle(obj{"mar_option": gamepkg.FestivityMarAcceptDuels})
		for _, peer := range peers {
			settle(obj{"mar_option": gamepkg.FestivityMarDisagreement, "asset_id": peer})
		}
		for _, m := range mine {
			settle(obj{"mar_option": gamepkg.FestivityMarBreakSelf, "marginalia_id": m.id})
		}
	}
}

// ── The Shake-Up ─────────────────────────────────────────────────────────────

type wgShake struct {
	Options []struct{ Key string } `json:"options"`
	Titles  []claimableTitleInfo   `json:"claimable_titles"`
	Roller  *int64                 `json:"current_roller_id"`
	Actor   *int64                 `json:"current_actor"`
	RollID  *int64                 `json:"open_roll_id"`
	Tokens  []shakeUpTokenRow      `json:"tokens"`
	Spend   *struct {
		Spend struct {
			ID       int64 `json:"id"`
			PlayerID int64 `json:"player_id"`
		} `json:"spend"`
		Round     int16   `json:"round"`
		RoundOpen bool    `json:"round_open"`
		Pending   []int64 `json:"pending_reactor_ids"`
	} `json:"open_spend"`
}

func (s wgShake) waiting() []int64 {
	switch {
	case s.Spend != nil && s.Spend.RoundOpen:
		return s.Spend.Pending
	case s.Spend != nil:
		return []int64{s.Spend.Spend.PlayerID}
	case s.Actor != nil:
		return []int64{*s.Actor}
	case s.Roller != nil:
		return []int64{*s.Roller}
	default:
		return nil
	}
}

func (g *wholeGame) shakeUpMoves(me int64) []wgMove {
	switch s := g.shake; {
	case s.Spend != nil && s.Spend.RoundOpen:
		var moves []wgMove
		for _, t := range s.Tokens {
			if t.ID != me {
				continue
			}
			for move := -int(t.ShakeUpTokens); move <= int(t.ShakeUpTokens); move++ {
				moves = append(moves, post(g.table("/shake-up/pick"),
					obj{"spend_id": s.Spend.Spend.ID, "round": s.Spend.Round, "move": move}))
			}
		}
		return g.shuffled(moves)
	case s.Spend != nil:
		commit := func(extra obj) wgMove {
			body := obj{"spend_id": s.Spend.Spend.ID}
			maps.Copy(body, extra)
			return post(g.table("/shake-up/commit"), body)
		}
		moves := []wgMove{commit(obj{"intent": "pay"}), commit(obj{"intent": "abandon"})}
		for _, m := range g.marks(g.owned(me, model.AssetPeer)) {
			moves = append(moves, commit(obj{
				"intent": "pay", "title_marginalia_id": m.id, "title_marginalia_text": wgText,
			}))
		}
		return g.shuffled(moves)
	case s.Actor != nil:
		var moves []wgMove
		spend := func(option string, extra obj) {
			body := obj{"option_key": option}
			maps.Copy(body, extra)
			moves = append(moves, post(g.table("/shake-up/spend"), body))
		}
		for _, o := range s.Options {
			spend(o.Key, nil)
			for _, title := range s.Titles {
				spend(o.Key, obj{"target_title_id": title.ID, "title_flavor": wgText})
			}
			for _, a := range g.all() {
				spend(o.Key, obj{"target_asset_id": a})
			}
			for _, m := range g.marks(g.all()) {
				spend(o.Key, obj{"target_asset_id": m.asset, "target_marginalia_id": m.id})
			}
		}
		return g.shuffled(moves)
	case s.RollID != nil:
		return g.rollMoves(me, *s.RollID)
	default:
		return nil
	}
}
