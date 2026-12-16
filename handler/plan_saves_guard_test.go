package handler

import (
	"go/ast"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The guard on who may save a plan's state.
//
// A move reads resolution_data, changes it and saves the whole blob back. Done with no
// lock, two requests both pass the same "not done yet" guard and spend twice, and the
// later save drops the earlier one's step. A move therefore runs inside updatePlanLocked,
// which saves for it: its own code has no save to call. This list names every function
// that saves state anyway, with why that is safe or which step of
// docs/work/next/plan-state-routes-double-tap-unlocked.md moves it, so it only shrinks:
//
//   - a function that saves and is not listed fails: a new route belongs in updatePlanLocked;
//   - a listed function that no longer saves fails: delete the entry.
//
// Like the closers' guard beside it, it reads identifiers, not calls, so a method value, a
// function value, a closure, a renamed wrapper (which itself saves, so it must be listed) and
// a handler kept in a package-level var are all seen, and so is a raw "UPDATE plans ...
// resolution_data" statement. A function marked wrapper saves on behalf of its caller, so its
// name is watched too: a new caller of it is a new save.
//
// What it cannot see: a save reached through an interface value or a func-valued field (there
// is none), a save through hfTx.save (an hfTx exists only inside hfRunLocked's lock), raw SQL
// kept in a package-level const, and whether a listed function that says it holds a lock
// still does: that is the race tests' job.

// saveNames are the calls that write a plan's state.
var saveNames = []string{"saveResolutionData", "SetPlanResolutionData", "SetFestivityHostOutcome"}

const saveByRawSQL = "UPDATE plans SET resolution_data"

var rawStateSQL = regexp.MustCompile(`(?is)update\s+plans\b.*\bresolution_data\b\s*=`)

type saveEntry struct {
	wrapper bool // saves what its caller decided: watch the name as well
	why     string
}

func locked(why string) saveEntry  { return saveEntry{why: "under a plan lock: " + why} }
func step(n, why string) saveEntry { return saveEntry{why: "step " + n + ": " + why} }
func once(why string) saveEntry    { return saveEntry{why: "one writer: " + why} }

// savesAllowed is keyed by "Func" or "Type.Method".
var savesAllowed = map[string]saveEntry{
	// ── the save itself, and the locked move that does it for every route ──
	"saveResolutionData": {why: "the save"},
	"lockAndUpdatePlan":  locked("updatePlanLocked's own save"),

	// ── one writer by construction ──
	"chHandler.OnResolve":    once("the kickoff, run by the request that started the plan"),
	"clHandler.OnResolve":    once("the kickoff"),
	"saHandler.OnResolve":    once("the kickoff"),
	"spHandler.OnResolve":    once("the kickoff"),
	"srHandler.OnResolve":    once("the kickoff"),
	"pdHandler.OnResolve":    once("the kickoff"),
	"pduelHandler.OnResolve": once("the kickoff"),
	"hfHandler.OnResolve":    once("the kickoff: one statement that changes two keys of the stored row"),
	"reaimHoldAtResolve":     once("the kickoff, holding a plan whose aim has gone"),
	"clHandler.OnPrepare":    once("preparation: the plan row is the transaction's own"),
	"mwHandler.OnPrepare":    once("preparation: the plan row is the transaction's own"),
	"createPlanInTx":         once("preparation: the plan row is the transaction's own"),
	"miStoreResData":         {wrapper: true, why: "one writer: preparation's peer count, on the new row"},
	"stashSecretRumor":       once("preparation: the plan row is the transaction's own"),
	"clScheduleNewMeeting":   once("a new plan row, inside its creator's lock"),
	"hfStampDuelType":        once("the duel plan a festivity has just created"),
	"applyCoOpt":             once("the counter-propaganda plan it has just created, inside make-choice's lock"),

	// ── under a plan lock of their own ──
	"applyAutoChoiceOnRoll":   locked("locks the plan in the roll's transaction"),
	"chMarChoiceInTx":         locked("its own transaction"),
	"clFinishRedelayInTx":     locked("its own transaction"),
	"clAdvanceLiaiseInTx":     locked("its own transaction"),
	"clKeepSecretInTx":        locked("its own transaction"),
	"clShareChoiceInTx":       locked("its own transaction"),
	"saveFestivity":           {wrapper: true, why: "under a plan lock: Host Festivity's, held by both its callers"},
	"hfClearPendingDuel":      locked("its own transaction"),
	"hfTx.save":               locked("an hfTx exists only inside hfRunLocked"),
	"mdNarrateHandler":        locked("its own transaction"),
	"pdJoinCouncilInTx":       locked("its own transaction"),
	"pdDeclineCouncilHandler": locked("its own transaction"),
	"pduelDeclareInTx":        locked("its own transaction"),
	"pduelRespondInTx":        locked("its own transaction"),
	"pduelCreateFinalRoll":    locked("the last bout's transaction"),
	"pduelElectChampionInTx":  locked("its own transaction"),
	"pduelSelectStakesInTx":   locked("its own transaction"),

	// ── not yet moved ──
	"chMakeStepHandler":              step("3", "Chronicle Histories' make steps"),
	"offerFairTrade":                 step("3", "Exchange Courtiers' offer"),
	"acceptFairTrade":                step("3", "Exchange Courtiers' accept"),
	"messyBreakHandler":              step("3", "Exchange Courtiers' messy break"),
	"ecRiposteBreakHandler":          step("3", "Exchange Courtiers' riposte break"),
	"ecRiposteSurrender":             step("3", "Exchange Courtiers' riposte surrender"),
	"mdDraftChoiceHandler":           step("4", "Make Demands' draft"),
	"mdCounterDemandHandler":         step("4", "Make Demands' counter-demand"),
	"consumePendingCounterDemandFor": step("4", "Make Demands' held counter-demand"),
	"mdDemandLeverageHandler":        step("4", "Make Demands' leverage"),
	"mdDemandRetargetHandler":        step("4", "Make Demands' retarget"),
	"mdApplyRetarget":                step("4", "Make Demands' retarget"),
	"createPeerHandler":              step("5", "Make Introductions' create-peer"),
	"introductionsArrivalHandler":    step("5", "Make Introductions' arrival"),
	"scheduleDelayedArrival":         step("5", "Make Introductions' delayed arrival"),
	"pdStartDebateHandler":           step("5", "Propose Decree's start-debate"),
	"pdAmendDecreeHandler":           step("5", "Propose Decree's amend"),
	"pdSkipAmendHandler":             step("5", "Propose Decree's skip"),
	"pdSetAddendumHandler":           step("5", "Propose Decree's addendum"),
	"pdEnactLawHandler":              step("5", "Propose Decree's enact-law"),
	"applyReAim":                     step("6", "the re-aim"),
	"restoreReAimOwed":               step("6", "the re-aim's undo"),
}

// saverScan is savers' state: the names to find and what each unit was found to use.
type saverScan struct {
	watched map[string]bool
	out     map[string][]string
}

func (s *saverScan) scan(unit string, nodes ...ast.Node) {
	for _, root := range nodes {
		ast.Inspect(root, func(n ast.Node) bool {
			switch x := n.(type) {
			case *ast.Ident:
				if s.watched[x.Name] {
					s.out[unit] = append(s.out[unit], x.Name)
				}
			case *ast.BasicLit:
				if x.Kind == token.STRING && rawStateSQL.MatchString(x.Value) {
					s.out[unit] = append(s.out[unit], saveByRawSQL)
				}
			}
			return true
		})
	}
}

// decl scans a top-level function, or each package-level var that has a value.
func (s *saverScan) decl(d ast.Decl) {
	switch d := d.(type) {
	case *ast.FuncDecl:
		if d.Body == nil {
			return
		}
		name := d.Name.Name
		if d.Recv != nil && len(d.Recv.List) == 1 {
			name = receiverName(d.Recv.List[0].Type) + "." + name
		}
		s.scan(name, d.Body)
	case *ast.GenDecl:
		for _, spec := range d.Specs {
			if vs, ok := spec.(*ast.ValueSpec); ok && d.Tok == token.VAR && len(vs.Values) > 0 {
				s.scan("var "+valueSpecNames(vs), valueNodes(vs)...)
			}
		}
	}
}

// savers returns, for each unit of the parsed files that writes plan state (or calls a
// wrapper that does), the names it uses. A unit is named as closerUses names it.
func savers(files map[string]*ast.File, wrappers []string) map[string][]string {
	s := &saverScan{watched: map[string]bool{}, out: map[string][]string{}}
	for _, n := range append(append([]string{}, saveNames...), wrappers...) {
		s.watched[n] = true
	}
	for _, f := range files {
		for _, d := range f.Decls {
			s.decl(d)
		}
	}
	return s.out
}

// saveProblems compares what the code saves with what the list allows. A listed function
// with no body to scan (saveResolutionData names no other save but the query) is judged by
// what it does name.
func saveProblems(files map[string]*ast.File, allowed map[string]saveEntry) []string {
	var wrappers []string
	for name, e := range allowed {
		if e.wrapper {
			wrappers = append(wrappers, name)
		}
	}
	found := savers(files, wrappers)
	var problems []string
	for unit, names := range found {
		if _, ok := allowed[unit]; !ok {
			problems = append(problems, unit+" saves plan state ("+names[0]+") and is not in savesAllowed: "+
				"a move decides and saves inside updatePlanLocked; otherwise list it with the reason")
		}
	}
	for unit := range allowed {
		if len(found[unit]) == 0 {
			problems = append(problems, "savesAllowed lists "+unit+", which no longer saves: delete the entry")
		}
	}
	sort.Strings(problems)
	return problems
}

func TestOnlyListedFunctionsSavePlanState(t *testing.T) {
	entries, err := os.ReadDir(".")
	require.NoError(t, err)
	srcs := map[string]string{}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			continue
		}
		b, rerr := os.ReadFile(filepath.Clean(name))
		require.NoError(t, rerr)
		srcs[name] = string(b)
	}
	_, files := parseCloserSources(t, srcs)
	assert.Empty(t, saveProblems(files, savesAllowed))
}

// The guard itself: it must see the ways a later session might save by accident, and say
// nothing when there is nothing to say.
func TestSavesGuard_SeesEveryWayRound(t *testing.T) {
	problemsFor := func(t *testing.T, src string, allowed map[string]saveEntry) []string {
		t.Helper()
		_, files := parseCloserSources(t, map[string]string{"a.go": "package handler\n" + src})
		return saveProblems(files, allowed)
	}
	requireOne := func(t *testing.T, got []string, want string) {
		t.Helper()
		require.Len(t, got, 1)
		assert.Contains(t, got[0], want)
	}

	t.Run("empty input finds nothing", func(t *testing.T) {
		assert.Empty(t, saveProblems(map[string]*ast.File{}, map[string]saveEntry{}))
		assert.Empty(t, problemsFor(t, "", nil))
	})
	t.Run("a scan that read nothing fails against the real list, never passes vacuously", func(t *testing.T) {
		got := problemsFor(t, "", savesAllowed)
		assert.Len(t, got, len(savesAllowed))
		assert.Contains(t, got[0], "no longer saves")
	})
	t.Run("a new route that saves", func(t *testing.T) {
		requireOne(t, problemsFor(t, "func newRoute() { _ = saveResolutionData() }", nil), "newRoute saves")
	})
	t.Run("the raw query", func(t *testing.T) {
		requireOne(t, problemsFor(t, "func r() { q.SetPlanResolutionData(ctx, p) }", nil), "r saves")
	})
	t.Run("a method value of the raw query", func(t *testing.T) {
		requireOne(t, problemsFor(t, "func r() { save := q.SetPlanResolutionData; save() }", nil), "r saves")
	})
	t.Run("a function value", func(t *testing.T) {
		requireOne(t, problemsFor(t, "func r() { save := saveResolutionData; save() }", nil), "r saves")
	})
	t.Run("a closure inside a locked move", func(t *testing.T) {
		requireOne(t, problemsFor(t,
			"func r() { updatePlanLocked(func() error { return saveResolutionData() }) }", nil), "r saves")
	})
	t.Run("a method of a type, and a package-level var", func(t *testing.T) {
		requireOne(t, problemsFor(t, "func (h *T) Do() { saveResolutionData() }", nil), "T.Do saves")
		requireOne(t, problemsFor(t, "var steps = []func(){func() { saveResolutionData() }}", nil), "var steps saves")
	})
	t.Run("raw SQL", func(t *testing.T) {
		requireOne(t, problemsFor(t,
			"func r() { pool.Exec(ctx, `UPDATE plans SET resolution_data = $1 WHERE id = $2`) }", nil), "r saves")
	})
	t.Run("a renamed helper that wraps the save is itself a save", func(t *testing.T) {
		got := problemsFor(t, "func keepState() { saveResolutionData() }\nfunc route() { keepState() }", nil)
		requireOne(t, got, "keepState saves")
	})
	t.Run("a new caller of a listed wrapper", func(t *testing.T) {
		got := problemsFor(t, "func keepState() { saveResolutionData() }\nfunc route() { keepState() }",
			map[string]saveEntry{"keepState": {wrapper: true}})
		requireOne(t, got, "route saves plan state (keepState)")
	})
	t.Run("a listed function that stopped saving must leave the list", func(t *testing.T) {
		requireOne(t, problemsFor(t, "func route() {}", map[string]saveEntry{"route": step("2", "x")}),
			"no longer saves")
	})
	t.Run("a declaration is not a save", func(t *testing.T) {
		assert.Empty(t, problemsFor(t, "func saveResolutionData() {}", nil))
	})
}
