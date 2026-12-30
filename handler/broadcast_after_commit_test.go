package handler

import (
	"go/ast"
	"go/importer"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The structural guard for "broadcast after commit" (tx.go): nothing a
// transaction runs may announce through a Manager that is not held, and nothing it runs
// may reach the database except through the transaction it was handed.
//
// The effect helpers write a row and broadcast it in one function. Inside a
// transaction they are safe only when the Manager they are handed is the
// transaction's own held one (deps.InTx's tx.Manager), whose events wait for the
// commit. Hand them the outer deps.Manager instead and the event goes out at once:
// if a later statement fails, other players' boards show a change that rolled
// back (a torn note, a destroyed asset) until they reload.
//
// A transaction's code is a closure, and the only Managers inside it are the ones
// it is handed or the ones it closes over. So this test type-checks the package and
// fails when a closure that is handed a transaction (a *dbgen.Queries, or anything
// carrying a *hub.Manager: InTx's tx, Host Festivity's *hfTx, an afterWrites step):
//
//   - uses a variable from outside itself through which a *hub.Manager can be
//     reached, at any link of a selector chain: the outer deps (deps.Manager.Get(id),
//     deps.Q, deps itself), a manager parameter, a handler struct holding one, a
//     map or slice of them, a package-level variable;
//   - calls a function value from outside itself (a helper closure built before
//     the transaction), unless that function is itself handed a transaction, in
//     which case the closure it was built from is checked where it is written.
//
// And it fails when a transaction is handed a method value whose receiver can reach
// a Manager (deps.InTx(ctx, d.runStep)): the method could use d's.
//
// The same walk refuses a closure that uses a *dbgen.Queries, a *db.Store or a pool from
// outside itself, or any variable that holds one (a handler struct with a store field: h.load(ctx),
// helper(ctx, h), the method value h.step), at any link of a selector chain (q, s.Q, h.store.Q). A
// query on that connection is not in the transaction: it does not see the transaction's
// own writes, it commits on its own whatever the transaction does, and one that takes a
// lock (a FOR UPDATE, a write to a row the transaction holds) waits for a transaction
// that is waiting for it. A plan's move (updatePlanLocked) holds the plan row for its
// whole body, so one pool query on that row is a deadlock that only a statement timeout
// ends. The closure's own tx / tq parameter is the only database handle it may use
// (store.WithQ(q), which only wraps the transaction's queries, is the one exception). A handle
// reached through a call or an index (getQ(h).X, arr[0].X) is refused too: the walk reads the
// type of each link, not only the variable it starts from.
//
// What it cannot see, so it does not claim to be airtight:
//
//   - a Manager behind an interface value or a func-valued field: the static type
//     does not say what is there;
//   - a named function (not a method value) handed as the callback, or called from
//     the closure, that reaches a Manager some way other than its arguments: only
//     a package-level Manager could do that, and there is none;
//   - code that opens a transaction without handing it a closure (there is none:
//     db.Store.InTx, Queries.InTx and PlanDeps.InTx all take one).
//
// The fix is to use what the closure was handed (tx.Manager, tx), and to open the
// transaction with deps.InTx or inTx rather than db.Store.InTx when it needs a
// Manager at all.

// isHubType reports whether t is the named type uneasy/hub.<name>.
func isHubType(t types.Type, name string) bool {
	n, ok := t.(*types.Named)
	return ok && n.Obj().Pkg() != nil && n.Obj().Pkg().Path() == "uneasy/hub" && n.Obj().Name() == name
}

// reachesManager reports whether a value of type t can reach a *hub.Manager: it is
// one, or holds one in a field (embedded or not), a pointer, a map, a slice, an
// array or a channel, at any depth. A hub.Held is the mechanism itself and does not
// count. Interfaces and funcs are opaque to it (see the guard's comment).
func reachesManager(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	if isHubType(t, "Manager") {
		return true
	}
	if isHubType(t, "Held") {
		return false
	}
	switch u := t.Underlying().(type) {
	case *types.Pointer:
		return reachesManager(u.Elem(), seen)
	case *types.Slice:
		return reachesManager(u.Elem(), seen)
	case *types.Array:
		return reachesManager(u.Elem(), seen)
	case *types.Chan:
		return reachesManager(u.Elem(), seen)
	case *types.Map:
		return reachesManager(u.Key(), seen) || reachesManager(u.Elem(), seen)
	case *types.Struct:
		for field := range u.Fields() {
			if reachesManager(field.Type(), seen) {
				return true
			}
		}
	}
	return false
}

// isQueries reports whether t is *dbgen.Queries.
func isQueries(t types.Type) bool {
	p, ok := t.(*types.Pointer)
	if !ok {
		return false
	}
	n, ok := p.Elem().(*types.Named)
	return ok && n.Obj().Pkg() != nil && n.Obj().Pkg().Path() == "uneasy/db/gen" && n.Obj().Name() == "Queries"
}

// isDatabaseHandle reports whether t is a handle on the database a transaction's code must
// not use from outside: a *dbgen.Queries, a *db.Store (whose embedded Queries is the pool's),
// or a pgx pool.
func isDatabaseHandle(t types.Type) bool {
	if p, ok := t.(*types.Pointer); ok {
		t = p.Elem()
	}
	n, ok := t.(*types.Named)
	if !ok || n.Obj().Pkg() == nil {
		return false
	}
	switch n.Obj().Pkg().Path() + "." + n.Obj().Name() {
	case "uneasy/db/gen.Queries", "uneasy/db.Store", "github.com/jackc/pgx/v5/pgxpool.Pool":
		return true
	}
	return false
}

// reachesDatabase reports whether a value of type t can reach a database handle: it is one, or
// holds one in a field (embedded or not), a pointer, a map, a slice, an array or a channel, at
// any depth. A handler struct that holds only a store reaches it, so h.load(ctx), helper(ctx, h)
// and the method value h.step are refused the way h.store.Q.X is. Interfaces and funcs are
// opaque to it (see the guard's comment).
func reachesDatabase(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	if isDatabaseHandle(t) {
		return true
	}
	switch u := t.Underlying().(type) {
	case *types.Pointer:
		return reachesDatabase(u.Elem(), seen)
	case *types.Slice:
		return reachesDatabase(u.Elem(), seen)
	case *types.Array:
		return reachesDatabase(u.Elem(), seen)
	case *types.Chan:
		return reachesDatabase(u.Elem(), seen)
	case *types.Map:
		return reachesDatabase(u.Key(), seen) || reachesDatabase(u.Elem(), seen)
	case *types.Struct:
		for field := range u.Fields() {
			if reachesDatabase(field.Type(), seen) {
				return true
			}
		}
	}
	return false
}

// buildsTransactionDeps reports whether chain[i], a database handle, is used only as
// the receiver of WithQ: the one call that wraps the transaction's queries in a copy of
// the outer store (tx.go's PlanDeps). It runs no query itself.
func buildsTransactionDeps(chain []ast.Expr, i int) bool {
	if i+1 >= len(chain) {
		return false
	}
	sel, ok := chain[i+1].(*ast.SelectorExpr)
	return ok && sel.Sel.Name == "WithQ"
}

// handedATransaction reports whether a function type's parameters make it a
// transaction's code: one is a *dbgen.Queries, or carries a Manager.
func handedATransaction(sig *types.Signature) bool {
	for v := range sig.Params().Variables() {
		t := v.Type()
		if isQueries(t) || reachesManager(t, map[types.Type]bool{}) {
			return true
		}
	}
	return false
}

// chainPrefixes returns, for each identifier inside body that roots a selector
// chain (a.b.c), the chain's prefixes from the root outward: a, a.b, a.b.c.
func chainPrefixes(body ast.Node) map[*ast.Ident][]ast.Expr {
	out := map[*ast.Ident][]ast.Expr{}
	inner := map[*ast.SelectorExpr]bool{}
	ast.Inspect(body, func(n ast.Node) bool {
		sel, ok := n.(*ast.SelectorExpr)
		if !ok || inner[sel] {
			return true
		}
		var chain []ast.Expr
		var x ast.Expr = sel
		for {
			sx, ok := x.(*ast.SelectorExpr)
			if !ok {
				break
			}
			inner[sx] = true
			chain = append(chain, sx)
			x = sx.X
		}
		if id, ok := x.(*ast.Ident); ok {
			chain = append(chain, id)
			for i, j := 0, len(chain)-1; i < j; i, j = i+1, j-1 {
				chain[i], chain[j] = chain[j], chain[i]
			}
			out[id] = chain
		}
		return true
	})
	return out
}

// transactionLeaks returns, sorted, every place in files where a transaction's code
// can reach a Manager that is not its own (see the guard's comment), and how many
// transaction closures it checked.
func transactionLeaks(fset *token.FileSet, files []*ast.File, info *types.Info) (leaks []string, checked int) {
	report := func(n ast.Node, what string) {
		pos := fset.Position(n.Pos())
		leaks = append(leaks, filepath.Base(pos.Filename)+":"+strconv.Itoa(pos.Line)+": "+what)
	}
	for _, file := range files {
		ast.Inspect(file, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.CallExpr:
				checkCallbacks(n, info, report)
			case *ast.FuncLit:
				sig, ok := info.TypeOf(n).(*types.Signature)
				if !ok || !handedATransaction(sig) {
					return true
				}
				checked++
				checkClosure(n, info, report)
			}
			return true
		})
	}
	sort.Strings(leaks)
	return leaks, checked
}

// checkCallbacks refuses a method value handed to a transaction when its receiver
// can reach a Manager: the method could announce through it.
func checkCallbacks(call *ast.CallExpr, info *types.Info, report func(ast.Node, string)) {
	for _, arg := range call.Args {
		sig, ok := info.TypeOf(arg).(*types.Signature)
		if !ok || !handedATransaction(sig) {
			continue
		}
		sel, ok := ast.Unparen(arg).(*ast.SelectorExpr)
		if !ok {
			continue
		}
		selection, ok := info.Selections[sel]
		if !ok || selection.Kind() != types.MethodVal {
			continue
		}
		if reachesManager(selection.Recv(), map[types.Type]bool{}) {
			report(arg, "method value "+types.ExprString(arg)+" handed a transaction; its receiver reaches a Manager")
		}
		if reachesDatabase(selection.Recv(), map[types.Type]bool{}) {
			report(
				arg,
				"method value "+types.ExprString(arg)+" handed a transaction; its receiver reaches the database",
			)
		}
	}
}

// checkClosure reports the outside variables a transaction's closure reaches a
// Manager through, and the outside function values it calls.
func checkClosure(lit *ast.FuncLit, info *types.Info, report func(ast.Node, string)) {
	chains := chainPrefixes(lit.Body)
	outside := func(id *ast.Ident) *types.Var {
		v, ok := info.Uses[id].(*types.Var)
		if !ok || v.IsField() || (v.Pos() >= lit.Pos() && v.Pos() < lit.End()) {
			return nil // not a variable, or the closure's own
		}
		return v
	}
	ast.Inspect(lit.Body, func(m ast.Node) bool {
		switch m := m.(type) {
		case *ast.Ident:
			if outside(m) == nil {
				return true
			}
			chain := chains[m]
			if chain == nil {
				chain = []ast.Expr{m}
			}
			for i, prefix := range chain {
				t := info.TypeOf(prefix)
				if t == nil {
					continue
				}
				if reachesManager(t, map[types.Type]bool{}) {
					report(m, types.ExprString(chain[len(chain)-1])+" reaches a Manager through "+
						types.ExprString(prefix)+", from outside the transaction")
					break
				}
				if reachesDatabase(t, map[types.Type]bool{}) && !buildsTransactionDeps(chain, i) {
					report(m, types.ExprString(chain[len(chain)-1])+" reaches the database through "+
						types.ExprString(prefix)+", from outside the transaction: use the transaction's own")
					break
				}
			}
		case *ast.CallExpr:
			id, ok := ast.Unparen(m.Fun).(*ast.Ident)
			if !ok {
				return true
			}
			v := outside(id)
			if v == nil {
				return true
			}
			if sig, ok := v.Type().Underlying().(*types.Signature); ok && !handedATransaction(sig) {
				report(m, "calls "+id.Name+", a function value from outside the transaction")
			}
		}
		return true
	})
}

// typeCheck parses srcs (file name → source) and type-checks them as one package.
func typeCheck(t *testing.T, fset *token.FileSet, path string, srcs map[string]string) ([]*ast.File, *types.Info) {
	t.Helper()
	names := make([]string, 0, len(srcs))
	for name := range srcs {
		names = append(names, name)
	}
	sort.Strings(names)
	var files []*ast.File
	for _, name := range names {
		file, err := parser.ParseFile(fset, name, srcs[name], 0)
		require.NoError(t, err, "parse %s", name)
		files = append(files, file)
	}
	info := &types.Info{
		Types:      map[ast.Expr]types.TypeAndValue{},
		Uses:       map[*ast.Ident]types.Object{},
		Defs:       map[*ast.Ident]types.Object{},
		Selections: map[*ast.SelectorExpr]*types.Selection{},
	}
	conf := types.Config{Importer: importer.ForCompiler(fset, "source", nil)}
	_, err := conf.Check(path, fset, files, info)
	require.NoError(t, err, "type-check %s", path)
	return files, info
}

// handlerSources is this package as typeCheck read it, without its tests.
type handlerSources struct {
	fset  *token.FileSet
	files []*ast.File
	info  *types.Info
}

var (
	handlerOnce    sync.Once
	handlerChecked handlerSources
)

// handlerPackage parses and type-checks the package once for every guard that reads
// it: the source importer takes seconds. A failure fails the test that ran it, and
// each guard after it fails here, having nothing to read.
func handlerPackage(t *testing.T) handlerSources {
	t.Helper()
	handlerOnce.Do(func() {
		entries, err := os.ReadDir(".")
		require.NoError(t, err)
		srcs := map[string]string{}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
				continue
			}
			src, err := os.ReadFile(filepath.Clean(name))
			require.NoError(t, err)
			srcs[name] = string(src)
		}
		fset := token.NewFileSet()
		files, info := typeCheck(t, fset, "uneasy/handler", srcs)
		handlerChecked = handlerSources{fset, files, info}
	})
	require.NotNil(t, handlerChecked.info, "the package did not type-check: see the guard that ran first")
	return handlerChecked
}

func TestTransactionsAnnounceOnlyThroughAHeldManager(t *testing.T) {
	pkg := handlerPackage(t)
	leaks, checked := transactionLeaks(pkg.fset, pkg.files, pkg.info)
	require.Positive(t, checked, "the guard found no transaction closures: its detection is broken")
	assert.Empty(t, leaks, "a transaction's code reaches a Manager that is not its own, so what it "+
		"broadcasts goes out before the commit. Use what the closure was handed (tx.Manager, tx) and open "+
		"the transaction with deps.InTx or inTx (tx.go)")
}

// guardFixture holds one example of each shape the guard must refuse, each line it
// must name marked "// leak", and the shapes it must let through.
const guardFixture = `package fixture

import (
	"context"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
)

type deps struct {
	Q       *dbgen.Queries
	Manager *hub.Manager
}

func (d *deps) InTx(ctx context.Context, fn func(tx *deps) error) error { return fn(d) }
func (d *deps) step(tx *deps) error                                      { return nil }

type registry struct{ byGame map[int64]*hub.Manager }

var global *hub.Manager

func broadcast(m *hub.Manager) {
	if h, ok := m.Get(1); ok {
		h.SendEvent(context.Background(), "x", nil)
	}
}

type handler struct{ store *db.Store }

func (h handler) load(ctx context.Context)          {}
func (h handler) step(tq *dbgen.Queries) error      { return nil }
func getQ(h handler) *dbgen.Queries                 { return h.store.Q }
func helper(ctx context.Context, h handler)         {}

func shapes(ctx context.Context, d *deps, r registry, m *hub.Manager, q *dbgen.Queries, s *db.Store, h handler, arr []*dbgen.Queries) {
	_ = d.InTx(ctx, func(tx *deps) error {
		if h, ok := d.Manager.Get(1); ok { // leak
			h.SendEvent(context.Background(), "x", nil)
		}
		return nil
	})
	_ = d.InTx(ctx, d.step) // leak
	announce := func() { broadcast(m) }
	_ = d.InTx(ctx, func(tx *deps) error {
		announce() // leak
		return nil
	})
	_ = d.InTx(ctx, func(tx *deps) error {
		broadcast(r.byGame[1]) // leak
		return nil
	})
	_ = d.InTx(ctx, func(tx *deps) error {
		broadcast(m) // leak
		return nil
	})
	_ = d.InTx(ctx, func(tx *deps) error {
		broadcast(global) // leak
		return nil
	})
	_ = d.Q.InTx(ctx, func(q *dbgen.Queries) error {
		_ = d.Q // leak
		return nil
	})
	_ = q.InTx(ctx, func(tq *dbgen.Queries) error {
		_, _ = q.GetPlanByID(ctx, 1) // leak
		return nil
	})
	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		_, _ = s.Q.GetPlanByID(ctx, 1) // leak
		return nil
	})
	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		_, _ = h.store.Q.GetPlanByID(ctx, 1) // leak
		return nil
	})

	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		h.load(ctx) // leak
		return nil
	})
	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		helper(ctx, h) // leak
		return nil
	})
	_ = s.InTx(ctx, h.step) // leak
	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		_, _ = getQ(h).GetPlanByID(ctx, 1) // leak
		return nil
	})
	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		_, _ = arr[0].GetPlanByID(ctx, 1) // leak
		return nil
	})

	// Let through: the transaction's own deps and queries, a nested transaction on
	// them, and a function value that is itself handed a transaction.
	_ = s.InTx(ctx, func(tq *dbgen.Queries) error {
		_, err := tq.GetPlanByID(ctx, 1)
		return err
	})
	run := func(tx *deps) error { broadcast(tx.Manager); return nil }
	_ = d.InTx(ctx, func(tx *deps) error {
		broadcast(tx.Manager)
		return tx.InTx(ctx, run)
	})
}
`

// The guard refuses each shape it claims to: a selector chain whose prefix reaches a
// Manager (deps.Manager.Get), a method value on a receiver holding one, a helper
// closure built outside, a Manager in a map, a manager parameter, a package-level
// Manager, the outer queries. And it lets the transaction's own deps through.
func TestTransactionGuardRefusesEachShape(t *testing.T) {
	fset := token.NewFileSet()
	files, info := typeCheck(t, fset, "fixture", map[string]string{"fixture.go": guardFixture})
	leaks, _ := transactionLeaks(fset, files, info)

	var want []int
	for i, line := range strings.Split(guardFixture, "\n") {
		if strings.HasSuffix(line, "// leak") {
			want = append(want, i+1)
		}
	}
	var got []int
	for _, leak := range leaks {
		parts := strings.SplitN(leak, ":", 3)
		line, err := strconv.Atoi(parts[1])
		require.NoError(t, err)
		got = append(got, line)
	}
	sort.Ints(got)
	got = slices.Compact(got) // a line can be refused for two reasons (a method value on a deps struct)
	assert.Equal(t, want, got, "the guard named these:\n%s", strings.Join(leaks, "\n"))
}
