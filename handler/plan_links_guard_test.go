package handler

import (
	"go/ast"
	"go/token"
	"go/types"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The structural guard for "shared code does not lean on one plan"
// (docs/decisions/architecture.md, the PlanHandler bullet): changing one plan
// should not reach into shared code.
//
// A plan's files are plan_<plan type>.go and plan_<plan type>_*.go, for each plan
// in the registry. Every other file of the package is shared. This test
// type-checks the package (handlerPackage, broadcast_after_commit_test.go) and fails when
// a shared file uses anything a plan's file declares: a function, type, constant,
// variable, method or field.
//
// The fix is one of two. Code that is general (a war outlasts the plan that
// declared it) moves to a shared file. Shared code that needs a plan to do its own
// part asks through a capability in plan_contract.go, which the plan implements.
//
// What it cannot see, so it does not claim to be airtight:
//
//   - one plan's file using another's;
//   - a plan's rule written straight into a shared file, which declares nothing in
//     a plan's file (declaredLogBody's war and liaison wording, and
//     applyLiaiseDelayResult in reveals.go);
//   - a shared file that switches on plan.PlanType or reads resData.Duel.Phase,
//     since model and game declare those. Don't remove a link that way: swapping a
//     plan file's alias for the game constant passes and untangles nothing;
//   - a shared variable or func value that a plan's file sets (in init, say): the
//     shared file uses only the shared name;
//   - a plan's field named by position in an unkeyed composite literal;
//   - a shared file that asserts a handler to an inline interface carrying one
//     plan's method, or gets one plan's handler with GetHandler(model.PlanX):
//     each names only what a shared file or model declares.

// sharedPlanFiles are the plan_*.go files that belong to no one plan. A new
// plan_*.go file that is neither one of these nor named for a registered plan
// fails, so it can't pass as shared by accident.
var sharedPlanFiles = []string{
	"plan_access.go",
	"plan_after_writes.go",
	"plan_aftermath.go",
	"plan_announce.go",
	"plan_contract.go",
	"plan_lock.go",
	"plan_preroll.go",
	"plan_reaim.go",
	"plan_registry.go",
	"plan_resolution.go",
	"plan_scenes.go",
	"plan_validation.go",
}

const (
	// The router's job is naming handlers.
	routesReason  = "a route mounted by name"
	redelayReason = "for now: the page still submits the liaison's redelay through the shared reveal " +
		"route; once it uses the plan's own route these entries go"
)

// planLinksAllowed are the links left on purpose, keyed by "file.go: Name" (a
// method or field as Type.name), with the reason. An entry that matches nothing
// fails.
var planLinksAllowed = map[string]string{
	"routes.go: GetDuelState":                  routesReason,
	"routes.go: GetLiaiseLookMarks":            routesReason,
	"routes.go: GetSeekRevealMarks":            routesReason,
	"reveals.go: clRevealSeatsFor":             redelayReason,
	"reveals.go: clSubmitRedelay":              redelayReason,
	"reveals.go: clRedelayResult.repeat":       redelayReason,
	"reveals.go: clRedelayResult.complete":     redelayReason,
	"reveals.go: clRedelayResult.finalized":    redelayReason,
	"reveals.go: clRedelayResult.submitted":    redelayReason,
	"reveals.go: clRedelayResult.total":        redelayReason,
	"reveals.go: clRedelayResult.resultDelay":  redelayReason,
	"reveals.go: clRedelayResult.entryResults": redelayReason,
}

// planLinkCheck is what planLinks checks a package against.
type planLinkCheck struct {
	plans   []string // the registered plan types, which name the plans' files
	shared  []string // the plan_*.go files that are shared
	allowed map[string]string
}

// planOf is the plan whose file name is, or "".
func (c planLinkCheck) planOf(name string) string {
	for _, p := range c.plans {
		if name == "plan_"+p+".go" || strings.HasPrefix(name, "plan_"+p+"_") {
			return p
		}
	}
	return ""
}

// fileProblems reports an input the check would pass on for the wrong reason: no
// plans, no files, a plan with no file, a plan_*.go that is nobody's, or a listed
// shared file that isn't there.
func (c planLinkCheck) fileProblems(names []string) []string {
	var problems []string
	if len(c.plans) == 0 {
		problems = append(problems, "no plans are registered, so no file is any plan's")
	}
	if len(names) == 0 {
		problems = append(problems, "no files were checked")
	}
	for _, name := range c.shared {
		if !slices.Contains(names, name) {
			problems = append(problems, "sharedPlanFiles lists "+name+", which is no file: delete the entry")
		}
	}
	found := map[string]bool{}
	for _, name := range names {
		p := c.planOf(name)
		found[p] = true
		if p == "" && strings.HasPrefix(name, "plan_") && !slices.Contains(c.shared, name) {
			problems = append(problems, name+" is named for no registered plan and is not in sharedPlanFiles: "+
				"name it plan_<plan type>_*.go, or list it if it serves every plan")
		}
	}
	for _, p := range c.plans {
		if !found[p] {
			problems = append(problems, "the plan "+p+" has no file named plan_"+p+".go")
		}
	}
	return problems
}

// declaredName is how planLinksAllowed and the failure name obj: Type.name for a
// method or a field.
func declaredName(obj types.Object) string {
	switch o := obj.(type) {
	case *types.Func:
		if recv := o.Signature().Recv(); recv != nil {
			t := recv.Type()
			if p, ok := t.(*types.Pointer); ok {
				t = p.Elem()
			}
			if n, ok := t.(*types.Named); ok {
				return n.Obj().Name() + "." + o.Name()
			}
		}
	case *types.Var:
		if !o.IsField() {
			break
		}
		scope := o.Pkg().Scope()
		for _, name := range scope.Names() {
			tn, ok := scope.Lookup(name).(*types.TypeName)
			if !ok {
				continue
			}
			if s, ok := tn.Type().Underlying().(*types.Struct); ok {
				for f := range s.Fields() {
					if f == o.Origin() {
						return name + "." + o.Name()
					}
				}
			}
		}
	}
	return obj.Name()
}

// planLinks returns, sorted, every problem in the type-checked files: each use a
// shared file makes of what a plan's file declares, and each way the check could
// pass for nothing.
func planLinks(fset *token.FileSet, files []*ast.File, info *types.Info, check planLinkCheck) []string {
	base := func(pos token.Pos) string { return filepath.Base(fset.Position(pos).Filename) }
	var names []string
	ours := map[string]bool{}
	for _, file := range files {
		name := base(file.Pos())
		names = append(names, name)
		ours[name] = true
	}
	problems := check.fileProblems(names)

	matched := map[string]bool{}
	for id, obj := range info.Uses {
		user := base(id.Pos())
		if check.planOf(user) != "" || !obj.Pos().IsValid() {
			continue
		}
		declared := base(obj.Pos())
		if !ours[declared] || check.planOf(declared) == "" {
			continue
		}
		key := user + ": " + declaredName(obj)
		if _, ok := check.allowed[key]; ok {
			matched[key] = true
			continue
		}
		problems = append(problems, user+":"+strconv.Itoa(fset.Position(id.Pos()).Line)+": uses "+
			declaredName(obj)+", which "+declared+" declares")
	}
	for key := range check.allowed {
		if !matched[key] {
			problems = append(problems, "planLinksAllowed lists "+key+", which matches nothing: delete the entry")
		}
	}
	sort.Strings(problems)
	return problems
}

func TestSharedCodeUsesNoPlansFile(t *testing.T) {
	check := planLinkCheck{shared: sharedPlanFiles, allowed: planLinksAllowed}
	for pt := range AllHandlers() {
		check.plans = append(check.plans, string(pt))
	}
	pkg := handlerPackage(t)
	assert.Empty(t, planLinks(pkg.fset, pkg.files, pkg.info, check),
		"shared code leans on one plan's file. If what it uses is general, move it to a shared file; "+
			"if shared code needs the plan to do its own part, ask through a capability in plan_contract.go")
}

// The guard refuses a call, a type in a signature, a constant, a method and a field,
// and fails rather than passing on nothing.
func TestPlanLinksGuard_RefusesEachShape(t *testing.T) {
	const plan = `package fixture
type duel struct{ phase int }
func (duel) Advance() {}
const duelDone = 1
type duelKind int
func startDuel() {}
func Current() duel { return duel{} }
`
	// Each line the guard must name is marked "// link".
	const shared = `package fixture
func call() {
	startDuel() // link
}
func signature(k duelKind) {} // link
var limit = duelDone // link
func method() {
	d := Current() // link
	d.Advance() // link
}
func field() int {
	return Current().phase // link
}
`
	run := func(t *testing.T, srcs map[string]string, check planLinkCheck) []string {
		t.Helper()
		fset := token.NewFileSet()
		files, info := typeCheck(t, fset, "fixture", srcs)
		return planLinks(fset, files, info, check)
	}
	duel := planLinkCheck{plans: []string{"duel"}}

	t.Run("each shape", func(t *testing.T) {
		got := run(t, map[string]string{"plan_duel.go": plan, "turn.go": shared}, duel)
		var want []int
		for i, line := range strings.Split(shared, "\n") {
			if strings.HasSuffix(line, "// link") {
				want = append(want, i+1)
			}
		}
		var lines []int
		for _, problem := range got {
			line, err := strconv.Atoi(strings.SplitN(problem, ":", 3)[1])
			require.NoError(t, err, problem)
			lines = append(lines, line)
		}
		slices.Sort(lines)
		assert.Equal(t, want, slices.Compact(lines), "the guard named these:\n%s", strings.Join(got, "\n"))
		all := strings.Join(got, "\n")
		for _, name := range []string{"startDuel", "duelKind", "duelDone", "duel.Advance", "duel.phase"} {
			assert.Contains(t, all, "uses "+name+", which plan_duel.go declares")
		}
	})
	t.Run("a second file of the same plan may use it", func(t *testing.T) {
		assert.Empty(t, run(t, map[string]string{"plan_duel.go": plan, "plan_duel_more.go": shared}, duel))
	})
	t.Run("an allowed link, and an entry that matches nothing", func(t *testing.T) {
		check := duel
		check.allowed = map[string]string{"turn.go: startDuel": "x", "turn.go: gone": "x"}
		got := run(t, map[string]string{
			"plan_duel.go": plan, "turn.go": "package fixture\nfunc f() { startDuel() }\n",
		}, check)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "turn.go: gone, which matches nothing")
	})
	t.Run("a plan_ file that is nobody's", func(t *testing.T) {
		got := run(t, map[string]string{
			"plan_duel.go": plan, "plan_dule_x.go": "package fixture\n",
		}, duel)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "plan_dule_x.go is named for no registered plan")
	})
	t.Run("a listed shared file that isn't there", func(t *testing.T) {
		check := duel
		check.shared = []string{"plan_gone.go"}
		got := run(t, map[string]string{"plan_duel.go": plan}, check)
		require.Len(t, got, 1)
		assert.Contains(t, got[0], "sharedPlanFiles lists plan_gone.go, which is no file")
	})
	t.Run("nothing to check is a failure", func(t *testing.T) {
		got := strings.Join(run(t, map[string]string{}, planLinkCheck{}), "\n")
		assert.Contains(t, got, "no plans are registered")
		assert.Contains(t, got, "no files were checked")
		got = strings.Join(run(t, map[string]string{"turn.go": "package fixture\n"}, duel), "\n")
		assert.Contains(t, got, "the plan duel has no file")
	})
}
