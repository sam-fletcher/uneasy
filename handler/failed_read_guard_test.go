package handler

// The guard for the shape read_failed.go fixes: a read's error answered as though
// nothing was there. It reads the source of this package and the middleware and
// fails when an error branch names a refusal status itself, instead of passing
// the error to respondLookup, lookupStatus or lookupErr.
//
// An error branch is an `if x != nil` or `case x != nil`, the `else` of an
// `if x == nil`, the `default` of a switch with a `case x == nil`, or a branch
// taken on `!errors.Is(x, pgx.ErrNoRows)`, where x was last assigned from a call.
// 404, 403 and 401 are refused after any call's error. 400 and 409 are refused
// only after a query that reads (q.GetX, s.Q.ListX, deps.Q.CountX...), since a
// bad id or body is an honest 400 and a write's unique violation an honest 409.
// A branch that errors.Is(x, pgx.ErrNoRows) or isNoRows(x) picks out may name any.
//
// It does NOT see:
//   - an error that is dropped (`_`), or a helper that answers false, zero or ""
//     when its read failed;
//   - a refusal after the branch, as in `if err == nil { return }` then 404;
//   - a status held in a variable, or written by a helper called in the branch
//     (a literal 404 is the linter's to catch, usestdlibvars);
//   - `switch err { case nil: ... default: }`, or `!(err == nil)`;
//   - a single result kept under a name that is not `e` and has no "err" in it;
//   - a branch picked by some other errors.Is or errors.AsType alone, or by a
//     bool that holds `err != nil`;
//   - an error that arrives as a parameter, rather than from a call here;
//   - 400 or 409 after the error of a helper that reads, rather than of a query
//     on a handle named q or .Q whose name starts Get, List, Count, Find or Lock.
//
// It FAILS some correct code. Inside an error branch, pick out "no rows" with an
// `if`: a `switch` there, or `if !errors.Is(...) { 500; return }` followed by
// the 404, is reported.

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// failedReadAllowed lists the calls whose error is not a database read's, so a
// refusal is the right answer to it. Keys are "<file>:<function called>".
var failedReadAllowed = map[string]string{
	"passkeys.go:ValidatePasskeyLogin": "the passkey's signature didn't check out: no database read",
}

// accountReaders are the only functions that may ask the context who is signed
// in. Any other handler goes through requireAccount, which knows a session that
// couldn't be read from no session.
var accountReaders = map[string]bool{
	"helpers.go:requireAccount":       true,
	"player_activity.go:saveTimeZone": true, // optional: a route that has already required a player
	"mute.go:endMutesOnMove":          true, // given a seat, so the route has already required a player
}

var (
	missingStatuses = map[string]bool{"StatusNotFound": true, "StatusForbidden": true, "StatusUnauthorized": true}
	invalidStatuses = map[string]bool{"StatusBadRequest": true, "StatusConflict": true}
	lookupHelpers   = map[string]bool{"respondLookup": true, "lookupStatus": true, "lookupErr": true}
)

// parseSources parses the non-test files of each folder. The /api/dev shortcuts
// are left out: production never mounts them. A folder with nothing to read is
// an error, so a moved package can't leave the guard passing on nothing.
func parseSources(dirs ...string) (*token.FileSet, map[string]*ast.File, error) {
	fset := token.NewFileSet()
	files := map[string]*ast.File{}
	for _, dir := range dirs {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return nil, nil, err
		}
		found := 0
		for _, e := range entries {
			name := e.Name()
			if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || name == "dev.go" ||
				strings.HasPrefix(name, "dev_") {
				continue
			}
			f, err := parser.ParseFile(fset, filepath.Join(dir, name), nil, 0)
			if err != nil {
				return nil, nil, err
			}
			files[name] = f
			found++
		}
		if found == 0 {
			return nil, nil, fmt.Errorf("no source to check in %s", dir)
		}
	}
	return fset, files, nil
}

// sources is the code the guards cover.
func sources(t *testing.T) (*token.FileSet, map[string]*ast.File) {
	t.Helper()
	fset, files, err := parseSources(".", "../middleware")
	require.NoError(t, err)
	return fset, files
}

// isQueryRead reports whether a call reads through a query handle: q.GetX,
// s.Q.ListX, deps.Q.CountX.
func isQueryRead(call *ast.CallExpr) bool {
	sel, ok := call.Fun.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	on := types.ExprString(sel.X)
	if on != "q" && !strings.HasSuffix(on, ".Q") {
		return false
	}
	return slices.ContainsFunc([]string{"Get", "List", "Count", "Find", "Lock"}, func(verb string) bool {
		return strings.HasPrefix(sel.Sel.Name, verb)
	})
}

// assigned is one assignment from a call, filed under the name its last (error)
// result took.
type assigned struct {
	pos  token.Pos
	call *ast.CallExpr
}

type errorAssignments map[string][]assigned

func (a errorAssignments) record(pos token.Pos, names, values []ast.Expr) {
	if len(values) != 1 {
		return
	}
	call, ok := values[0].(*ast.CallExpr)
	if !ok {
		return
	}
	// A name or a field: `err`, `out.err`.
	name := types.ExprString(names[len(names)-1])
	// The last of several results, or a single one named for an error: a lone
	// value compared with nil is otherwise a pointer.
	errorName := name == "e" || strings.Contains(strings.ToLower(name), "err")
	if name != "_" && (len(names) > 1 || errorName) {
		a[name] = append(a[name], assigned{pos, call})
	}
}

func assignmentsIn(body *ast.BlockStmt) errorAssignments {
	a := errorAssignments{}
	ast.Inspect(body, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.AssignStmt:
			a.record(x.Pos(), x.Lhs, x.Rhs)
		case *ast.ValueSpec:
			names := make([]ast.Expr, len(x.Names))
			for i, id := range x.Names {
				names[i] = id
			}
			a.record(x.Pos(), names, x.Values)
		}
		return true
	})
	return a
}

// errorOf is the error cond compares with nil by op, and the call it last came
// from. For op !=, `!errors.Is(x, pgx.ErrNoRows)` counts too: it is taken for a
// failed read. The call is nil when cond tests no such thing.
func (a errorAssignments) errorOf(cond ast.Expr, op token.Token) (name string, call *ast.CallExpr) {
	found := func(x string) {
		for _, from := range a[x] {
			if from.pos < cond.End() {
				name, call = x, from.call
			}
		}
	}
	ast.Inspect(cond, func(n ast.Node) bool {
		switch e := n.(type) {
		case *ast.BinaryExpr:
			if x, y := types.ExprString(e.X), types.ExprString(e.Y); e.Op == op && y == "nil" {
				found(x)
			} else if e.Op == op && x == "nil" {
				found(y)
			}
		case *ast.UnaryExpr:
			if x := noRowsTestOf(e.X); e.Op == token.NOT && op == token.NEQ && x != "" {
				found(x)
			}
		}
		return true
	})
	return name, call
}

// noRowsTestOf is the error that e asks "is this no rows?" of, or "".
func noRowsTestOf(e ast.Expr) string {
	switch x := ast.Unparen(e).(type) {
	case *ast.CallExpr:
		if len(x.Args) == 1 && calleeName(x) == "isNoRows" {
			return types.ExprString(x.Args[0])
		}
		if len(x.Args) == 2 && types.ExprString(x.Fun) == "errors.Is" &&
			types.ExprString(x.Args[1]) == "pgx.ErrNoRows" {
			return types.ExprString(x.Args[0])
		}
	case *ast.BinaryExpr:
		if x.Op == token.EQL && types.ExprString(x.Y) == "pgx.ErrNoRows" {
			return types.ExprString(x.X)
		}
	}
	return ""
}

// meansNoRows reports whether cond holds only when there is no such row.
func meansNoRows(cond ast.Expr) bool {
	if be, ok := ast.Unparen(cond).(*ast.BinaryExpr); ok {
		switch be.Op {
		case token.LAND:
			return meansNoRows(be.X) || meansNoRows(be.Y)
		case token.LOR:
			return meansNoRows(be.X) && meansNoRows(be.Y)
		}
	}
	return noRowsTestOf(cond) != ""
}

// notNoRows reports whether cond is exactly "not no rows", so its else is.
func notNoRows(cond ast.Expr) bool {
	not, ok := ast.Unparen(cond).(*ast.UnaryExpr)
	return ok && not.Op == token.NOT && noRowsTestOf(not.X) != ""
}

// refusals is every refusal status an error branch names itself, where errName
// is the branch's error and call is where it came from.
func refusals(branch ast.Node, errName string, call *ast.CallExpr) []*ast.SelectorExpr {
	var found []*ast.SelectorExpr
	var scan func(n ast.Node) bool
	scan = func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.IfStmt:
			// Inside the branch, "no such row" told apart: only the other side
			// is still the failed read's.
			if meansNoRows(x.Cond) {
				if x.Else != nil {
					ast.Inspect(x.Else, scan)
				}
				return false
			}
			if notNoRows(x.Cond) {
				ast.Inspect(x.Body, scan)
				return false
			}
		case *ast.CallExpr:
			// The helpers take the status as an argument. It only counts when
			// they are given this branch's error.
			if lookupHelpers[calleeName(x)] && slices.ContainsFunc(x.Args, func(arg ast.Expr) bool {
				return types.ExprString(arg) == errName
			}) {
				return false
			}
		case *ast.SelectorExpr:
			status := x.Sel.Name
			if types.ExprString(x.X) == "http" &&
				(missingStatuses[status] || invalidStatuses[status] && isQueryRead(call)) {
				found = append(found, x)
			}
		}
		return true
	}
	ast.Inspect(branch, scan)
	return found
}

// failedReadOffenders returns "<line> <status> after <call>" for every error
// branch in body that names a refusal status itself.
func failedReadOffenders(fset *token.FileSet, file string, body *ast.BlockStmt) []string {
	assignments := assignmentsIn(body)
	var offenders []string
	check := func(cond ast.Expr, op token.Token, branch ast.Node) {
		errName, call := assignments.errorOf(cond, op)
		if call == nil || meansNoRows(cond) || failedReadAllowed[file+":"+calleeName(call)] != "" {
			return
		}
		for _, x := range refusals(branch, errName, call) {
			offenders = append(offenders,
				fset.Position(x.Pos()).String()+" "+x.Sel.Name+" after "+calleeName(call))
		}
	}
	// A switch that names success leaves every failure to its default.
	checkDefault := func(sw *ast.SwitchStmt) {
		var success ast.Expr
		var fallback []ast.Stmt
		for _, s := range sw.Body.List {
			clause, ok := s.(*ast.CaseClause)
			if !ok {
				continue
			}
			if clause.List == nil {
				fallback = clause.Body
			}
			for _, cond := range clause.List {
				if _, call := assignments.errorOf(cond, token.EQL); call != nil {
					success = cond
				}
			}
		}
		if success == nil {
			return
		}
		for _, s := range fallback {
			check(success, token.EQL, s)
		}
	}
	ast.Inspect(body, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.SwitchStmt:
			if x.Tag == nil {
				checkDefault(x)
			}
		case *ast.IfStmt:
			check(x.Cond, token.NEQ, x.Body)
			if x.Else != nil {
				check(x.Cond, token.EQL, x.Else)
			}
		case *ast.CaseClause:
			for _, cond := range x.List {
				for _, s := range x.Body {
					check(cond, token.NEQ, s)
				}
			}
		}
		return true
	})
	// A branch inside a branch is read once for each.
	slices.Sort(offenders)
	return slices.Compact(offenders)
}

func TestFailedReadsAreNotAnsweredAsRefusals(t *testing.T) {
	fset, files := sources(t)
	var offenders []string
	for name, f := range files {
		for _, d := range f.Decls {
			if fn, ok := d.(*ast.FuncDecl); ok && fn.Body != nil {
				offenders = append(offenders, failedReadOffenders(fset, name, fn.Body)...)
			}
		}
	}
	sort.Strings(offenders)
	assert.Empty(t, offenders, "a failed read answers 500: pass the error to respondLookup, "+
		"lookupStatus or lookupErr (read_failed.go), which keep the status for pgx.ErrNoRows alone")
}

// The guard must see the shape in each way it claims to.
func TestFailedReadGuardSeesTheShape(t *testing.T) {
	cases := map[string]struct {
		body  string
		wants int
	}{
		"plain":        {`x, err := q.Get(); if err != nil { respondErr(w, http.StatusNotFound, "m") }`, 1},
		"another name": {`x, e := load(); if e != nil { respondErr(w, http.StatusForbidden, "m") }`, 1},
		"with a mismatch": {
			`x, err := q.Get(); if err != nil || x.GameID != g { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"in the if": {`if _, err := q.Get(); err != nil { return httpErr(http.StatusNotFound, "m") }`, 1},
		"returned":  {`x, err := s.Q.GetIt(); if err != nil { return http.StatusBadRequest, "m" }`, 1},
		"else of == nil": {
			`x, err := q.Get(); if err == nil { ok() } else { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"switch": {
			`x, err := q.Get(); switch { case err != nil: respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"other errors.Is": {
			`x, err := q.Get(); if err != nil && !errors.Is(err, context.Canceled) { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"helper given nil": {
			`x, err := q.Get(); if err != nil { respondLookup(ctx, w, nil, http.StatusNotFound, "m") }`,
			1,
		},
		"through a helper": {
			`x, err := q.Get(); if err != nil { respondLookup(ctx, w, err, http.StatusNotFound, "m") }`,
			0,
		},
		"no rows only": {
			`x, err := q.Get(); if errors.Is(err, pgx.ErrNoRows) { respondErr(w, http.StatusNotFound, "m") }`,
			0,
		},
		"a bad id": {
			`x, err := strconv.ParseInt(v, 10, 64); if err != nil { respondErr(w, http.StatusBadRequest, "m") }`,
			0,
		},
		"told apart below": {
			`x, err := q.Get(); if err != nil { if errors.Is(err, pgx.ErrNoRows) { respondErr(w, http.StatusNotFound, "m") } }`,
			0,
		},
		"in its else": {
			`x, err := q.Get(); if err != nil { if errors.Is(err, pgx.ErrNoRows) { ok() } else { respondErr(w, http.StatusNotFound, "m") } }`,
			1,
		},
		"var declaration": {`var x, err = q.Get(); if err != nil { respondErr(w, http.StatusNotFound, "m") }`, 1},
		"single result":   {`err := q.Exec(); if err != nil { respondErr(w, http.StatusNotFound, "m") }`, 1},
		"another error": {
			`x, err := q.Get(); if err != nil { respondLookup(ctx, w, other, http.StatusNotFound, "m") }`,
			1,
		},
		"a found pointer": {`m := q.Find(); if m != nil { respondErr(w, http.StatusConflict, "m") }`, 0},
		"a write's 409":   {`x, err := q.Create(); if err != nil { respondErr(w, http.StatusConflict, "m") }`, 0},
		"a 500":           {`x, err := q.Get(); if err != nil { respondInternalErr(w, r, "m", err) }`, 0},
		"default after == nil": {
			`x, err := q.Get(); switch { case err == nil: ok(); default: respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"default beside no rows": {
			`x, err := q.Get(); switch { case err == nil: ok(); case errors.Is(err, pgx.ErrNoRows): respondErr(w, http.StatusNotFound, "m"); default: respondErr(w, http.StatusForbidden, "m") }`,
			1,
		},
		"negated no rows": {
			`x, err := q.Get(); if err != nil && !errors.Is(err, pgx.ErrNoRows) { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"negated alone": {
			`x, err := q.Get(); if !errors.Is(err, pgx.ErrNoRows) { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"negated isNoRows": {
			`x, err := q.Get(); if !isNoRows(err) { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"negated below": {
			`x, err := q.Get(); if err != nil { if !errors.Is(err, pgx.ErrNoRows) { respondErr(w, http.StatusNotFound, "m") } }`,
			1,
		},
		"negated, else is no rows": {
			`x, err := q.Get(); if err != nil { if !errors.Is(err, pgx.ErrNoRows) { fail() } else { respondErr(w, http.StatusNotFound, "m") } }`,
			0,
		},
		"no rows or any error": {
			`x, err := q.Get(); if errors.Is(err, pgx.ErrNoRows) || err != nil { respondErr(w, http.StatusNotFound, "m") }`,
			1,
		},
		"isNoRows": {
			`x, err := q.Get(); if err != nil { if isNoRows(err) { respondErr(w, http.StatusNotFound, "m") } else { fail() } }`,
			0,
		},
		"nil first": {`x, err := q.Get(); if nil != err { respondErr(w, http.StatusNotFound, "m") }`, 1},
		"a lone e":  {`e := q.Exec(); if e != nil { respondErr(w, http.StatusNotFound, "m") }`, 1},
		"a field":   {`out.err = q.Get(); if out.err != nil { respondErr(w, http.StatusNotFound, "m") }`, 1},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, "x.go", "package p\nfunc f() {\n"+c.body+"\n}", 0)
			require.NoError(t, err)
			fn, ok := f.Decls[0].(*ast.FuncDecl)
			require.True(t, ok)
			assert.Len(t, failedReadOffenders(fset, "x.go", fn.Body), c.wants)
		})
	}
}

// With nothing to read, the guards would pass whatever the code did.
func TestFailedReadGuardNeedsSource(t *testing.T) {
	onlyTests := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(onlyTests, "x_test.go"), []byte("package p\n"), 0o600))
	for _, empty := range []string{t.TempDir(), onlyTests} {
		_, _, err := parseSources(".", empty)
		assert.ErrorContains(t, err, "no source to check")
	}
}

func TestSignedInAccountIsAskedForInOnePlace(t *testing.T) {
	_, files := sources(t)
	var offenders []string
	for name, f := range files {
		if name == "auth.go" {
			continue // where it is defined
		}
		for _, d := range f.Decls {
			where := name + ":"
			if fn, ok := d.(*ast.FuncDecl); ok {
				where += fn.Name.Name
			}
			ast.Inspect(d, func(n ast.Node) bool {
				if id, ok := n.(*ast.Ident); ok && id.Name == "AccountFromContext" && !accountReaders[where] {
					offenders = append(offenders, where)
				}
				return true
			})
		}
	}
	sort.Strings(offenders)
	assert.Empty(t, offenders, "call requireAccount: AccountFromContext is nil both when nobody is "+
		"signed in and when the session couldn't be read")
}
