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
	"plan_clandestinely_liaise_helpers.go:clSubmitRedelay":     {"clandestinely_liaise redelay-reveal"},
	"plan_clandestinely_liaise_phases.go:clShareChoiceHandler": {"clandestinely_liaise share-choice"},
	"plan_make_introductions.go:introductionsArrivalHandler":   {"make_introductions introductions-arrival"},
	"plan_make_introductions.go:introductionsMarHandler": {
		"make_introductions introductions-mar broken_journey",
	},
	"plan_make_introductions.go:introductionsMarginaliaHandler": {"make_introductions introductions-marginalia"},
	"plan_make_war_join.go:mwJoinHandler":                       {"make_war join-war"},
	"plan_make_war_payments.go:mwPayBattleCostHandler":          {"make_war pay-battle-cost"},
	"prologue.go:ChoosePrologue": {"prologue choose (a take)", "prologue choose (a make and ANY)",
		"prologue choose (the last claim enters ranking)"},
	"reveals.go:submitDelayFace": {"reveals submit (delay face)"},
}

// heldSiteExempt are sites that need no case, each with the reason. Never a route that
// simply has not been given a case: that is heldSiteNotYetCovered.
var heldSiteExempt = map[string]string{
	"prologue_ranking.go:SettleParkedRankings": "runs once at server start, not in a request; every event it makes is held like any other",
	"prologue.go:autoResolveAfterRankingEntry": "the tests' and tools' way into the ranking step; ChoosePrologue does the same " +
		"work inside its own transaction, which the 'last claim enters ranking' case covers",
	"prologue.go:enterPrologueRanking": "the tests' and tools' way into the ranking step; see autoResolveAfterRankingEntry",
}

// heldSiteNotYetCovered are the sites that predate this guard and have no case yet. Their
// transactions are still held (InTx cannot be opened any other way), and the static guard in
// broadcast_after_commit_test.go checks that their closures never reach the outer Manager;
// what they lack is the table's proof that a forced rollback announces nothing and a commit
// announces in order.
//
// This list never grows. A new transactional route gets a case in the table, or an entry in
// heldSiteExempt with the reason it needs none. Deleting a line here when its case lands is
// the only edit it takes. TestHeldRouteSites_LegacyListNeverGrows pins its size.
var heldSiteNotYetCovered = []string{
	"plan_chronicle_histories.go:chMarChoiceHandler",
	"plan_clandestinely_liaise_phases.go:clAdvanceLiaiseHandler",
	"plan_clandestinely_liaise_phases.go:clKeepSecretHandler",
	"plan_make_demands_narration.go:mdNarrateHandler",
	"plan_host_festivity_lock.go:hfRunLocked", // the one transaction every Host Festivity route runs in
	"plan_make_war_join.go:mwJoinDuringDelayVote",
	"plan_make_war_payments.go:mwTakeSurrenderAssetHandler",
	"plan_propose_decree.go:pdCreateLawAsset",
	"plan_propose_decree_routes.go:pdDeclineCouncilHandler",
	"plan_propose_decree_routes.go:pdJoinCouncilHandler",
	"plan_propose_duel_bouts.go:pduelBoutDeclareHandler",
	"plan_propose_duel_bouts.go:pduelBoutRespondHandler",
	"plan_propose_duel_setup.go:pduelElectChampionHandler",
	"plan_propose_duel_setup.go:pduelSelectStakesHandler",
	"plan_spread_propaganda.go:spCreateArtifactHandler",
	"plan_spread_rumors_routes.go:srStoreSourceSecret",
	"prologue_closing.go:ClosingReady",
	"prologue_committed_hearts.go:CommitTrackHearts",
	"prologue_committed_hearts.go:SetPrologueDone",
	"shake_up_pay_abandon.go:ShakeUpAnnounce",
	"shake_up_pay_abandon.go:ShakeUpCommit",
	"shake_up_rounds.go:ShakeUpPick",
	"shake_up_rounds.go:ShakeUpWithdraw",
	"tables.go:CreateTable",
	"tables.go:JoinTable",
	"turn.go:commitStepFive",
}

// heldSiteNotYetCoveredMax is the length of heldSiteNotYetCovered when the guard landed.
const heldSiteNotYetCoveredMax = 26

// txCallKind classifies one call expression: not a transaction at all (""), a transaction
// that holds events ("held"), one that cannot announce anything ("plain": db.Store.InTx,
// whose callback gets only a *dbgen.Queries), or one the guard cannot read, as the reason.
func txCallKind(call *ast.CallExpr) string {
	var callee string
	switch f := call.Fun.(type) {
	case *ast.Ident:
		callee = f.Name
	case *ast.SelectorExpr:
		callee = f.Sel.Name
	}
	if callee != "inTx" && callee != "InTx" {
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
	legacy := map[string]bool{}
	for _, s := range heldSiteNotYetCovered {
		legacy[s] = true
	}

	var missing []string
	for site, pos := range sites {
		_, covered := heldSiteCovered[site]
		_, exempt := heldSiteExempt[site]
		if !covered && !exempt && !legacy[site] {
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
		if _, dup := heldSiteExempt[s]; dup || legacy[s] {
			stale = append(stale, s+" is covered and also listed as exempt or not-yet-covered")
		}
	}
	for s := range heldSiteExempt {
		check(s, "heldSiteExempt")
		if legacy[s] {
			stale = append(stale, s+" is exempt and also listed as not-yet-covered")
		}
	}
	for _, s := range heldSiteNotYetCovered {
		check(s, "heldSiteNotYetCovered")
	}
	sort.Strings(stale)
	assert.Empty(t, stale, "these entries name no held transaction in the package any more (the function moved, "+
		"was renamed or lost its transaction); delete or fix them")
}

func TestHeldRouteSites_LegacyListNeverGrows(t *testing.T) {
	assert.LessOrEqual(t, len(heldSiteNotYetCovered), heldSiteNotYetCoveredMax,
		"heldSiteNotYetCovered only shrinks: give the new transactional route a case in the held-route table")
}
