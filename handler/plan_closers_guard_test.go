package handler

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The guard on who may close a plan.
//
// A plan that finishes because of a move closes in that move's own transaction (closeIfDone,
// reached from updatePlanLocked, applyAutoChoiceOnRoll and the duel's last bout). The other
// way to close one is a step of its own after the move (autoCompleteIfDone,
// finalizePlanResolution, maybeAutoComplete, resolvePlan, setPlanResult), which a server that
// stops between the two strands: the plan finished, resolving, with nobody able to finish it.
// Those callers are being moved onto the lock one plan at a time
// (docs/work/next/plan-state-routes-double-tap-unlocked.md), so this list names each one that
// is left, with the reason, and only shrinks:
//
//   - a function that uses a closer and is not listed fails: a new caller is a new step that
//     can be stranded;
//   - a listed function that no longer uses the closer it is listed for fails: delete the entry
//     (that is the point: the list is the work still to do).
//
// It reads identifiers, not calls, so the ways round a call are caught too: a method value
// (f := deps.Q.SetPlanResult), a function value (close := setPlanResult), a closure inside the
// function, and a renamed wrapper (the wrapper itself uses a closer, so it must be listed). What
// it cannot see is a closer reached through an interface value or a func-valued field; there is
// none (the handlers are plain functions).

// closerNames are the identifiers that close a plan, or announce that one closed.
var closerNames = []string{
	"setPlanResult", "setPlanResultIfResolving", // plan_announce.go, over the raw queries
	"SetPlanResult", "SetPlanResultIfResolving", // the raw queries
	"resolvePlan", "finalizePlanResolution", "maybeAutoComplete", "autoCompleteIfDone",
	"announcePlanResolved", "announceStoredResolution",
	"closeInTx", "closeIfDone",
}

// closerEntry is one function allowed to use closers, and the reason.
type closerEntry struct {
	uses []string
	why  string
}

// closersAllowed is keyed by "Func" or "Type.Method". Reasons that start "step N" are the
// plan-state-routes item's step that moves the caller onto the lock.
var closersAllowed = map[string]closerEntry{
	// ── the closers themselves ──
	"setPlanResult": {
		[]string{"SetPlanResult"},
		"the wrapper over the raw query, which notes the change",
	},
	"setPlanResultIfResolving": {
		[]string{"SetPlanResultIfResolving"},
		"the wrapper over the raw query, which notes the change",
	},
	"closeInTx": {
		[]string{"setPlanResultIfResolving"},
		"the close inside a move's transaction: the one caller of the conditional store",
	},
	"finalizePlanResolution": {
		[]string{"setPlanResultIfResolving", "announceStoredResolution"},
		"the close as a step of its own, for the callers below that are not yet one transaction",
	},
	"resolvePlan": {
		[]string{"setPlanResult", "announceStoredResolution"},
		"the unconditional close, for the callers below",
	},
	"announceStoredResolution": {[]string{"announcePlanResolved"}, "the announcement after a stored close"},
	"maybeAutoComplete": {
		[]string{"finalizePlanResolution"},
		"the close as a step of its own: Exchange Courtiers and Propose Decree's routes (steps 3 and 5)",
	},
	"autoCompleteIfDone": {
		[]string{"maybeAutoComplete"},
		"the repair for a plan stranded before closes moved into the move, and the close after a route not yet locked",
	},

	// ── inside a move's transaction ──
	"lockAndUpdatePlan": {
		[]string{"closeIfDone"},
		"updatePlanLocked's own close, after the move's save, under its lock",
	},
	"closeIfDone": {
		[]string{"closeInTx"}, "decides whether the plan is finished, on the locked row",
	},
	"applyAutoChoiceOnRoll": {
		[]string{"closeInTx"},
		"the outcome a plan records when the dice land, inside the roll's transaction",
	},

	// ── after the move, not yet one transaction with it ──
	"respondChoiceErr": {
		[]string{"autoCompleteIfDone"},
		"repairs a stranded plan when its choice is refused as already made",
	},
	"withAutoComplete": {
		[]string{"autoCompleteIfDone"},
		"step 2: Spread Propaganda's and Spread Rumors' routes not yet locked",
	},
	"srRespondTakeConsentHandler": {
		[]string{"autoCompleteIfDone"},
		"repairs a stranded plan when a take lapses (PR 1)",
	},
	"CompletePlan": {
		[]string{"finalizePlanResolution"},
		"the Complete button: moves into a lock with the next PR of this item",
	},
	"ecAutoCompleteAfterRiposte": {[]string{"maybeAutoComplete"}, "step 3: Exchange Courtiers' riposte"},
	"messyBreakHandler":          {[]string{"maybeAutoComplete"}, "step 3: Exchange Courtiers' messy break"},
	"acceptFairTrade": {
		[]string{"setPlanResult", "announcePlanResolved"},
		"step 3: Exchange Courtiers' fair trade",
	},
	"pdEnactLawHandler": {[]string{"maybeAutoComplete"}, "step 5: Propose Decree's enact-law"},
	"introductionsArrivalHandler": {
		[]string{"finalizePlanResolution", "autoCompleteIfDone"}, "step 5: Make Introductions' arrival",
	},
	"introductionsMarHandler": {
		[]string{"autoCompleteIfDone"}, "moves into its own transaction with the next PR of this item",
	},
	"introductionsMarginaliaHandler": {
		[]string{"autoCompleteIfDone"}, "moves into its own transaction with the next PR of this item",
	},
	"mdFinishPick":           {[]string{"autoCompleteIfDone"}, "step 4: Make Demands' draft pick"},
	"mdCounterDemandHandler": {[]string{"autoCompleteIfDone"}, "step 4: Make Demands' counter-demand"},

	// ── closes that are one step by design, or belong to another mechanism ──
	"hfEndEventInTx":          {[]string{"resolvePlan"}, "already inside Host Festivity's own transaction"},
	"mwHandler.OnResolve":     {[]string{"resolvePlan"}, "Make War resolves at kickoff, which the owner left as it is"},
	"reaimHoldAtResolve":      {[]string{"resolvePlan"}, "a fizzled re-aim closes at kickoff (startPlanResolution)"},
	"spDeclineCounterHandler": {[]string{"resolvePlan"}, "step 2: Spread Propaganda's decline"},
	"clFinishRedelayInTx": {
		[]string{"setPlanResult", "announcePlanResolved"},
		"already inside Liaise's transaction; announces after",
	},
	"planFellThrough": {
		[]string{"announcePlanResolved"},
		"a fall-through at the turn's end: no result, cancelled",
	},
}

// closerUses returns, for each top-level function in the parsed files, the closer names
// it uses. A function's name is "Func" or "Type.Method"; closures count for the function that
// holds them. The declaration of a closer is not a use of it.
func closerUses(fset *token.FileSet, files map[string]*ast.File) map[string]map[string]bool {
	watched := map[string]bool{}
	for _, n := range closerNames {
		watched[n] = true
	}
	out := map[string]map[string]bool{}
	for _, f := range files {
		for _, d := range f.Decls {
			fd, ok := d.(*ast.FuncDecl)
			if !ok || fd.Body == nil {
				continue
			}
			name := fd.Name.Name
			if fd.Recv != nil && len(fd.Recv.List) == 1 {
				name = receiverName(fd.Recv.List[0].Type) + "." + name
			}
			ast.Inspect(fd.Body, func(n ast.Node) bool {
				if id, ok := n.(*ast.Ident); ok && watched[id.Name] {
					if out[name] == nil {
						out[name] = map[string]bool{}
					}
					out[name][id.Name] = true
				}
				return true
			})
		}
	}
	_ = fset
	return out
}

func receiverName(e ast.Expr) string {
	switch t := e.(type) {
	case *ast.StarExpr:
		return receiverName(t.X)
	case *ast.Ident:
		return t.Name
	case *ast.IndexExpr:
		return receiverName(t.X)
	}
	return "?"
}

// closerProblems compares what the code uses with what the list allows.
func closerProblems(uses map[string]map[string]bool, allowed map[string]closerEntry) []string {
	var problems []string
	for fn, names := range uses {
		entry, listed := allowed[fn]
		for n := range names {
			if !listed {
				problems = append(
					problems,
					fn+" uses "+n+" and is not in closersAllowed: a close that is a step after the move can "+
						"be stranded by a stopped server; close inside the move's transaction (updatePlanLocked) or list it with a reason",
				)
				continue
			}
			if !containsString(entry.uses, n) {
				problems = append(problems, fn+" uses "+n+", which its closersAllowed entry does not list")
			}
		}
	}
	for fn, entry := range allowed {
		for _, n := range entry.uses {
			if !uses[fn][n] {
				problems = append(
					problems,
					"closersAllowed lists "+fn+" for "+n+", which it no longer uses: delete the entry",
				)
			}
		}
	}
	sort.Strings(problems)
	return problems
}

func containsString(s []string, v string) bool {
	return slices.Contains(s, v)
}

func parseCloserSources(t *testing.T, srcs map[string]string) (*token.FileSet, map[string]*ast.File) {
	t.Helper()
	fset := token.NewFileSet()
	files := map[string]*ast.File{}
	for name, src := range srcs {
		f, err := parser.ParseFile(fset, name, src, 0)
		require.NoError(t, err, name)
		files[name] = f
	}
	return fset, files
}

func TestOnlyListedFunctionsClosePlans(t *testing.T) {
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
	fset, files := parseCloserSources(t, srcs)
	assert.Empty(t, closerProblems(closerUses(fset, files), closersAllowed))
}

// The guard itself: it must see the ways a later session might close a plan by accident, and
// say nothing when there is nothing to say.
func TestClosersGuard_SeesEveryWayRound(t *testing.T) {
	problemsFor := func(t *testing.T, srcs map[string]string, allowed map[string]closerEntry) []string {
		t.Helper()
		fset, files := parseCloserSources(t, srcs)
		return closerProblems(closerUses(fset, files), allowed)
	}
	const head = "package handler\n"

	t.Run("empty input finds nothing", func(t *testing.T) {
		assert.Empty(t, problemsFor(t, map[string]string{}, map[string]closerEntry{}))
		assert.Empty(t, problemsFor(t, map[string]string{"a.go": head}, map[string]closerEntry{}))
	})
	t.Run("a scan that read nothing fails against the real list, never passes vacuously", func(t *testing.T) {
		got := problemsFor(t, map[string]string{"a.go": head}, closersAllowed)
		assert.NotEmpty(t, got)
		assert.Contains(t, got[0], "no longer uses")
	})
	t.Run("a new caller", func(t *testing.T) {
		got := problemsFor(t, map[string]string{"a.go": head + "func newRoute() { _ = resolvePlan() }"}, nil)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "newRoute uses resolvePlan")
	})
	t.Run("a caller inside a closure", func(t *testing.T) {
		got := problemsFor(
			t,
			map[string]string{"a.go": head + "func r() { f := func() { autoCompleteIfDone() }; f() }"},
			nil,
		)
		assert.Len(t, got, 1)
	})
	t.Run("a method of a type", func(t *testing.T) {
		got := problemsFor(t, map[string]string{"a.go": head + "func (h *T) Do() { maybeAutoComplete() }"}, nil)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "T.Do uses maybeAutoComplete")
	})
	t.Run("a renamed helper that wraps a closer is itself a caller", func(t *testing.T) {
		got := problemsFor(t, map[string]string{"a.go": head +
			"func closeItQuietly() { finalizePlanResolution() }\nfunc route() { closeItQuietly() }"}, nil)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "closeItQuietly uses finalizePlanResolution")
	})
	t.Run("a function value", func(t *testing.T) {
		got := problemsFor(
			t,
			map[string]string{"a.go": head + "func route() { closeIt := setPlanResult; closeIt() }"},
			nil,
		)
		assert.Len(t, got, 1)
	})
	t.Run("a method value of the raw query", func(t *testing.T) {
		got := problemsFor(
			t,
			map[string]string{"a.go": head + "func route() { closeIt := q.SetPlanResultIfResolving; closeIt() }"},
			nil,
		)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "SetPlanResultIfResolving")
	})
	t.Run("a listed caller that stopped calling must leave the list", func(t *testing.T) {
		got := problemsFor(t, map[string]string{"a.go": head + "func route() {}"},
			map[string]closerEntry{"route": {[]string{"resolvePlan"}, "was step 2"}})
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "no longer uses")
	})
	t.Run("a listed caller that uses a second closer it is not listed for", func(t *testing.T) {
		got := problemsFor(t, map[string]string{"a.go": head + "func route() { resolvePlan(); setPlanResult() }"},
			map[string]closerEntry{"route": {[]string{"resolvePlan"}, "step 2"}})
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "route uses setPlanResult")
	})
	t.Run("a declaration is not a use", func(t *testing.T) {
		assert.Empty(t, problemsFor(t, map[string]string{"a.go": head + "func resolvePlan() {}"}, nil))
	})
}
