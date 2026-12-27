package handler

import (
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The structural guard for the held-broadcast table (broadcast_after_commit_integration_test.go).
//
// A route that opens its transaction with inTx or deps.InTx sends its events after the
// commit and drops them on a rollback (tx.go). The table proves that for each route in it:
// forced to fail after its effects have run, the request announces nothing, and run for
// real it announces each event once, in order. A route nobody put in the table has no such
// proof, and nothing used to notice a new one: it could announce before the commit with no
// test failing.
//
// So this test finds every function in the package that opens a held transaction (a call to
// inTx, or to InTx with a callback handed a *PlanDeps) and requires it to be either
//
//   - in heldSiteCovered, naming the held-route case that forces it to roll back, or
//   - in heldSiteExempt, with the reason it needs no case, or
//   - in heldSiteNotYetCovered, the sites that predate this guard.
//
// The unit is the function that contains the call (file:function), not the route: a helper
// like commitStepFive serves two routes, and the case that drives one drives its call.
// The integration side (TestHeldRoutes_*) checks the other half: that each case really
// reaches the sites it claims, by looking for them on the stack of the forced rollback.
//
// Transactions that carry no Manager (db.Store.InTx, whose callback is handed only a
// *dbgen.Queries) cannot announce anything and are not what this guards.

// heldSiteCovered maps a held-transaction site to the names of the cases in the held-route
// table that force it to roll back and checks what it announces on commit.
var heldSiteCovered = map[string][]string{
	"assets_marginalia.go:AddMarginalia":                       {"add marginalia (a card asset in the prologue)"},
	"late_arrivals.go:LateArrivalArrive":                       {"late-arrivals arrive"},
	"plan_clandestinely_liaise_helpers.go:clSubmitRedelay":     {"clandestinely_liaise redelay-reveal"},
	"plan_clandestinely_liaise_phases.go:clShareChoiceHandler": {"clandestinely_liaise share-choice"},
	"plan_make_introductions.go:introductionsArrivalHandler":   {"make_introductions introductions-arrival"},
	"plan_resolution.go:CompletePlan": {
		"chronicle_histories complete (a stand-in wraps the scene)",
	},
	"plan_make_introductions.go:introductionsMarHandler": {
		"make_introductions introductions-mar broken_journey",
	},
	"plan_make_introductions.go:introductionsMarginaliaHandler": {"make_introductions introductions-marginalia"},
	"plan_make_war_join.go:mwJoinHandler":                       {"make_war join-war"},
	"plan_make_war_payments.go:mwPayBattleCostHandler":          {"make_war pay-battle-cost"},
	"plan_make_war_payments.go:mwTakeSurrenderAssetHandler":     {"make_war take-surrender-asset"},
	"plan_make_war_peace.go:mwProposePeaceHandler":              {"make_war propose-peace"},
	"plan_make_war_peace.go:mwVotePeaceHandler": {
		"make_war vote-peace (reject)", "make_war vote-peace (the last accept)"},
	"plan_make_war_peace.go:mwWithdrawPeaceHandler": {"make_war withdraw-peace"},
	"plan_reaim.go:ReAim":                           {"exchange_courtiers reaim"},
	"rolls_leverage.go:Vote":                        {"difficulty vote (the last one)"},
	"prologue.go:ChoosePrologue": {"prologue choose (a take)", "prologue choose (a make and ANY)",
		"prologue choose (the last claim enters ranking)"},
	"plans.go:PreparePlan": {
		"prepare-plan", "prepare-plan (a secret rumor)", "prepare-plan (a war)"},
	"reveals.go:submitDelayFace":                          {"reveals submit (delay face)"},
	"plan_seek_answers_routes.go:saCastRollHandler":       {"seek_answers seek-cast-roll"},
	"plan_seek_answers_routes.go:saDeclareTruthHandler":   {"seek_answers declare-truth"},
	"plan_seek_answers_routes.go:saAskQuestionHandler":    {"seek_answers ask-question"},
	"plan_seek_answers_routes.go:saAnswerQuestionHandler": {"seek_answers answer-question"},
	"plan_seek_answers_routes.go:saVetoQuestionHandler":   {"seek_answers veto-question"},
	"plan_seek_answers_routes.go:saBreakResourceHandler":  {"seek_answers break-resource"},
	"plan_seek_answers_routes.go:saRevealSecretHandler":   {"seek_answers reveal-secret"},
	"plan_seek_answers_routes.go:saForfeitStepHandler":    {"seek_answers forfeit-step"},
	"plan_spread_propaganda.go:spCastRollHandler":         {"cast spread_propaganda sp-cast-roll"},
	"plan_spread_rumors_routes.go:srCastRollHandler":      {"cast spread_rumors sr-cast-roll"},
	"plan_chronicle_histories.go:chCastRollHandler":       {"cast chronicle_histories cast-roll"},
	"plan_make_introductions.go:finalizePeersHandler":     {"cast make_introductions finalize-peers"},
	"plan_propose_decree_routes.go:pdCallRollHandler":     {"cast propose_decree call-roll"},
	"plan_exchange_courtiers.go:declineFairTrade":         {"cast exchange_courtiers fair-trade decline"},
	"plan_exchange_courtiers.go:offerFairTrade":           {"exchange_courtiers fair-trade offer"},
	"plan_exchange_courtiers.go:acceptFairTrade":          {"exchange_courtiers fair-trade accept"},
	"plan_exchange_courtiers.go:messyBreakHandler":        {"exchange_courtiers messy-break"},
	"plan_exchange_courtiers.go:ecRiposteBreakHandler": {
		"exchange_courtiers riposte-break", "exchange_courtiers riposte-break (surrender)"},
	"plan_chronicle_histories.go:chMakeStepHandler":            {"chronicle_histories make-step"},
	"plan_spread_rumors_routes.go:srBreakTargetHandler":        {"spread_rumors break-target"},
	"plan_spread_rumors_routes.go:srForfeitStepHandler":        {"spread_rumors forfeit-step"},
	"plan_spread_rumors_routes.go:srHideSourceHandler":         {"spread_rumors hide-source"},
	"plan_resolution.go:makeChoiceLocked":                      {"make-choice (exchange_courtiers forfeit)"},
	"plan_make_demands_counter.go:mdDraftChoiceHandler":        {"make_demands draft-choice (the last pick)"},
	"plan_make_demands_counter.go:mdCounterDemandHandler":      {"make_demands counter-demand"},
	"plan_make_demands_leverage.go:mdDemandLeverageHandler":    {"make_demands demand-leverage"},
	"plan_make_demands_leverage.go:mdDemandRetargetHandler":    {"make_demands demand-retarget"},
	"plan_spread_rumors_routes.go:srRespondTakeConsentHandler": {"spread_rumors respond-take-consent"},
	"plan_spread_rumors_routes.go:srRequestTakeConsentHandler": {
		"spread_rumors request-take-consent (asks the victim)",
		"spread_rumors request-take-consent (self-consent)",
	},
	"plan_spread_rumors_routes.go:srCounterRumorHandler": {"spread_rumors sr-counter-rumor"},
	"plan_spread_propaganda.go:spGivePeerHandler":        {"spread_propaganda give-peer"},
	"plan_spread_propaganda.go:spBreakSelfHandler":       {"spread_propaganda break-self"},
	"plan_spread_propaganda.go:spCreateArtifactHandler":  {"spread_propaganda create-artifact"},
	"plan_spread_propaganda.go:spForfeitStepHandler":     {"spread_propaganda sp-forfeit-step"},
	"plan_spread_propaganda.go:spDeclineCounterHandler":  {"spread_propaganda sp-decline-counter"},

	"plan_propose_decree_routes.go:pdStartDebateHandler": {"propose_decree start-debate"},
	"plan_propose_decree_routes.go:pdAmendDecreeHandler": {"propose_decree amend-decree"},
	"plan_propose_decree_routes.go:pdSkipAmendHandler":   {"propose_decree skip-amend"},
	"plan_propose_decree_routes.go:pdSetAddendumHandler": {"propose_decree set-addendum"},
	"plan_propose_decree_routes.go:pdEnactLawHandler": {"propose_decree enact-law (make)",
		"propose_decree enact-law (mar)"},
	"plan_chronicle_histories.go:chMarChoiceHandler":       {"chronicle_histories mar-choice (break_artifact)"},
	"plan_propose_duel_setup.go:pduelElectChampionHandler": {"propose_duel elect-champion"},
	"plan_propose_duel_setup.go:pduelSelectStakesHandler":  {"propose_duel select-stakes (the second commit)"},
	"plan_propose_duel_bouts.go:pduelBoutDeclareHandler":   {"propose_duel bout-declare"},
	"plan_propose_duel_bouts.go:pduelBoutRespondHandler":   {"propose_duel bout-respond (the last bout)"},
	"plan_host_festivity.go:hfGuestRollHandler": {
		"host_festivity guest-roll (roll)", "host_festivity guest-roll (opt out)"},
	"plan_host_festivity.go:hfGuestChoiceHandler":                {"host_festivity guest-choice (break_self)"},
	"plan_host_festivity_routes.go:hfHostChoiceHandler":          {"host_festivity host-choice (spread_rumor)"},
	"plan_host_festivity_routes.go:hfChallengeDuelHandler":       {"host_festivity challenge-duel"},
	"plan_host_festivity_routes.go:hfRespondChallengeHandler":    {"host_festivity respond-challenge (accept)"},
	"plan_host_festivity_routes.go:hfInsistHostMarHandler":       {"host_festivity insist-host-mar"},
	"plan_host_festivity_routes.go:hfResolveHostMarHandler":      {"host_festivity resolve-host-mar (break_self)"},
	"plan_host_festivity.go:hfEndEventHandler":                   {"host_festivity end-event"},
	"plan_clandestinely_liaise_phases.go:clAdvanceLiaiseHandler": {"clandestinely_liaise advance-liaise"},
	"plan_clandestinely_liaise_phases.go:clKeepSecretHandler":    {"clandestinely_liaise keep-secret (the second)"},
	"plan_make_demands_narration.go:mdNarrateHandler":            {"make_demands demand-narrate"},
	"plan_make_war_join.go:mwJoinDuringDelayVote":                {"make_war join-war (during the delay vote)"},
	"plan_propose_decree_routes.go:pdJoinCouncilHandler":         {"propose_decree join-council"},
	"plan_propose_decree_routes.go:pdDeclineCouncilHandler":      {"propose_decree decline-council"},
	"prologue_closing.go:ClosingReady":                           {"prologue closing-ready (the last)"},
	"turn.go:RefreshAssets":                                      {"turn refresh-assets"},
	"shake_up_pay_abandon.go:ShakeUpAnnounce":                    {"shake-up spend (announce)"},
	"shake_up_rounds.go:ShakeUpPick":                             {"shake-up pick (the last in the round)"},
	"shake_up_rounds.go:ShakeUpWithdraw":                         {"shake-up withdraw"},
	"shake_up_pay_abandon.go:ShakeUpCommit":                      {"shake-up commit (pay a raised cost)"},
	"tables.go:JoinTable":                                        {"tables join"},
}

// heldSiteExempt are sites that need no case, each with the reason. Never a route that
// simply has not been given a case: that is heldSiteNotYetCovered.
var heldSiteExempt = map[string]string{
	"plan_resolution.go:onResolveLocked": "the kickoff's hook, inside whichever request starts the plan, after " +
		"the flip has committed and been announced, so a rollback there is not a silent request. " +
		"TestKickoffRetarget_FailedHookLeavesNothing forces it and checks the hook's event is dropped",
	"plan_make_demands_counter.go:answerPendingCounterDemand": "a savepoint of PreparePlan's transaction: it only " +
		"writes rows and announces nothing, and its caller (PreparePlan) announces, held",
	"prologue_ranking.go:SettleParkedRankings": "runs once at server start, not in a request; every event it makes is held like any other",
	"tables.go:CreateTable": "announces nothing anyone can hear: the game it makes gets its hub only after " +
		"the commit (manager.GetOrCreate), so there is no socket for the main character's event to reach",
	"plan_host_festivity_lock.go:hfRunLocked": "a wrapper (heldWrappers): the one transaction every Host Festivity " +
		"route runs in. Its callers are the sites",
	"turn.go:commitStepFive": "a wrapper (heldWrappers): step five's transaction, for Pass Focus and Refresh Assets. " +
		"Its callers are the sites",
	"plan_preroll.go:castPlanRoll": "a wrapper (heldWrappers): the cast of a plan's roll, in updatePlanLocked's " +
		"transaction. Its callers are the sites",
	"plan_lock.go:updatePlanLocked": "a wrapper (heldWrappers): the plan-row-locked transaction for the routes " +
		"one player can overlap with themselves. Its callers are the sites",
	"plan_lock.go:updatePlanLockedClosing": "a wrapper (heldWrappers): updatePlanLocked that says which plan its " +
		"move closed. Its callers are the sites",
	"plan_lock.go:lockAndUpdatePlan": "a wrapper (heldWrappers): the one transaction under updatePlanLocked and " +
		"castPlanRoll. Its callers are the sites",
	"rolls_dice.go:finalizeRoll": "called by every route that can leave a roll with everyone ready (ready, " +
		"leverage, the vote's skip, a demand winner's choice) after its own announcements, and by the duel's last " +
		"bout, which is a site of its own. It holds a roll's settling in one transaction; " +
		"TestCloseInOneTransaction_ARollAndTheOutcomeItAppliesAreOneMove forces it to roll back and checks " +
		"nothing is announced, and TestCloseInOneTransaction_TwoRequestsSettleARollOnce that it commits once",
}

// heldSiteNotYetCovered are the sites that predate this guard and have no case yet, each with
// the reason it is still here. Their transactions are still held (InTx cannot be opened any
// other way), and the static guard in broadcast_after_commit_test.go checks that their
// closures never reach the outer Manager; what they lack is the table's proof that a forced
// rollback announces nothing and a commit announces in order.
//
// This list never grows. A new transactional route gets a case in the table, or an entry in
// heldSiteExempt with the reason it needs none, and never heldPredatesGuard, which would be
// false of it. Deleting a line here when its case lands is the only edit it takes.
var heldSiteNotYetCovered = map[string]string{}

// heldPredatesGuard is the reason shared by the sites older than this guard.
const heldPredatesGuard = "older than the guard: docs/work/next/held-route-cases.md"

// heldWrappers are functions that open a held transaction on their callers' behalf, so the
// call to inTx sits in the wrapper and the routes sit one level up. Without this a new Host
// Festivity route that calls hfRunLocked, or a new caller of commitStepFive or updatePlanLocked, adds no
// site and the guard stays silent. Each caller of a wrapper is a site of its own, and the wrapper's own
// site is exempt (its callers are what the table must drive). Wrappers one level deep only: a
// wrapper called through another helper is not seen, so add the helper here too.
var heldWrappers = map[string]bool{
	"hfRunLocked": true, "commitStepFive": true, "updatePlanLocked": true, "castPlanRoll": true,
	"updatePlanLockedClosing": true, "lockAndUpdatePlan": true,
}

// calleeName is the name a call expression calls, or "" for anything but a plain or
// selector call.
func calleeName(call *ast.CallExpr) string {
	switch f := call.Fun.(type) {
	case *ast.Ident:
		return f.Name
	case *ast.SelectorExpr:
		return f.Sel.Name
	}
	return ""
}

// txCallKind classifies one call expression: not a transaction at all (""), a transaction
// that holds events ("held"), one that cannot announce anything ("plain": db.Store.InTx,
// whose callback gets only a *dbgen.Queries), or one the guard cannot read, as the reason.
func txCallKind(call *ast.CallExpr) string {
	if callee := calleeName(call); callee != "inTx" && callee != "InTx" {
		if heldWrappers[callee] {
			return "held"
		}
		return ""
	}
	for _, arg := range call.Args {
		lit, isLit := arg.(*ast.FuncLit)
		if !isLit {
			continue
		}
		params := lit.Type.Params.List
		if len(params) == 0 {
			break
		}
		switch typ := types.ExprString(params[0].Type); typ {
		case "*PlanDeps":
			return "held"
		case "*dbgen.Queries":
			return "plain"
		default:
			return "unclassified callback " + typ
		}
	}
	// No literal callback: a method value or a named function, which the guard cannot read.
	return "unclassified callback (not a function literal)"
}

// heldTransactionSites parses the package's non-test files and returns every function
// that opens a held transaction, as "file:function" with the call's position for the
// message. A call the guard cannot classify is returned too, with the reason, so the
// guard fails loudly instead of skipping what it cannot read.
func heldTransactionSites(t *testing.T) map[string]string {
	t.Helper()
	entries, err := os.ReadDir(".")
	require.NoError(t, err)
	fset := token.NewFileSet()
	sites := map[string]string{}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || name == "tx.go" {
			continue // tx.go is the mechanism itself
		}
		file, err := parser.ParseFile(fset, name, nil, 0)
		require.NoError(t, err, name)
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				switch kind := txCallKind(call); kind {
				case "", "plain":
				case "held":
					sites[name+":"+fn.Name.Name] = fset.Position(call.Pos()).String()
				default:
					sites[name+":"+fn.Name.Name] = kind + " at " + fset.Position(call.Pos()).String()
				}
				return true
			})
		}
	}
	return sites
}

func TestEveryHeldTransactionIsInTheHeldRouteTable(t *testing.T) {
	sites := heldTransactionSites(t)
	var missing []string
	for site, pos := range sites {
		_, covered := heldSiteCovered[site]
		_, exempt := heldSiteExempt[site]
		_, legacy := heldSiteNotYetCovered[site]
		if !covered && !exempt && !legacy {
			missing = append(missing, site+" ("+pos+")")
		}
	}
	sort.Strings(missing)
	assert.Empty(t, missing, "each function above opens a held transaction (inTx / deps.InTx) that the held-route "+
		"table does not drive. Add a case to broadcast_after_commit_integration_test.go and name it in "+
		"heldSiteCovered, or add the site to heldSiteExempt with the reason it needs none")

	// Stale entries: a site that no longer exists, or listed twice, hides the next miss.
	var stale []string
	check := func(site, where string) {
		if _, ok := sites[site]; !ok {
			stale = append(stale, site+" in "+where)
		}
	}
	for s := range heldSiteCovered {
		check(s, "heldSiteCovered")
		_, exempt := heldSiteExempt[s]
		if _, legacy := heldSiteNotYetCovered[s]; exempt || legacy {
			stale = append(stale, s+" is covered and also listed as exempt or not-yet-covered")
		}
	}
	for s := range heldSiteExempt {
		check(s, "heldSiteExempt")
		if _, legacy := heldSiteNotYetCovered[s]; legacy {
			stale = append(stale, s+" is exempt and also listed as not-yet-covered")
		}
	}
	for s := range heldSiteNotYetCovered {
		check(s, "heldSiteNotYetCovered")
	}
	sort.Strings(stale)
	assert.Empty(t, stale, "these entries name no held transaction in the package any more (the function moved, "+
		"was renamed or lost its transaction); delete or fix them")
}

func TestHeldRouteSites_EveryListedSiteSaysWhy(t *testing.T) {
	for _, list := range []map[string]string{heldSiteExempt, heldSiteNotYetCovered} {
		for site, reason := range list {
			assert.NotEmptyf(t, strings.TrimSpace(reason), "%s is listed with no reason", site)
		}
	}
}
