package handler

// The guard for a request body that fails to decode and is carried on with as if it
// were empty. `_ = json.NewDecoder(r.Body).Decode(&body)` reads "no body" and "half a
// body" the same way, and half a body is what a phone leaves behind when it drops
// mid-send: Chronicle Histories cast the dice with no artifacts and no scene, and the
// retry was told the dice had already been cast. A body is optional only when it is
// absent, which Decode reports as io.EOF; any other error is refused (turn.go's
// end-scene does it: `err != nil && !errors.Is(err, io.EOF)`).
//
// It reads the source of this package and fails on a call to a Decode method whose
// error is dropped:
//   - `_ = dec.Decode(&v)`;
//   - `dec.Decode(&v)` as a statement, or under `go` or `defer`;
//   - `err := dec.Decode(&v)` whose name is then used only as `_ = err`.
//
// decodeOptionalBody (helpers.go) answers 400 itself and reports false, so a call whose
// result is dropped answers 400 and then carries on with the move. The same three shapes
// fail for it.
//
// It does NOT see: a decode error that is checked and then ignored in the branch
// (`if err != nil { }`), one handed to a helper that drops it, an error kept in a
// variable that is read by something that does not act on it, a decoder that is not
// named Decode (json.Unmarshal of a request body), or a body read some other way.

import (
	"go/ast"
	"go/parser"
	"go/token"
	"sort"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// isMethodDecode reports whether e is a call to a method named Decode: a decoder
// reading a request body.
func isMethodDecode(e ast.Expr) bool {
	call, ok := e.(*ast.CallExpr)
	if !ok {
		return false
	}
	sel, ok := call.Fun.(*ast.SelectorExpr)
	return ok && sel.Sel.Name == "Decode"
}

// optionalBodyHelper is the helper that decodes a body that may be absent
// (handler/helpers.go). The guard looks for it by name, so a rename of it would
// make its callers invisible: blindSpots fails the guard when none is found.
const optionalBodyHelper = "decodeOptionalBody"

// isOptionalBodyCall reports whether e is a call to optionalBodyHelper.
func isOptionalBodyCall(e ast.Expr) bool {
	call, ok := e.(*ast.CallExpr)
	if !ok {
		return false
	}
	id, ok := call.Fun.(*ast.Ident)
	return ok && id.Name == optionalBodyHelper
}

// isDecodeCall reports whether e is a call whose failure the caller must act on: a
// method named Decode, or the optional-body helper.
func isDecodeCall(e ast.Expr) bool {
	return isMethodDecode(e) || isOptionalBodyCall(e)
}

func isBlank(e ast.Expr) bool {
	id, ok := e.(*ast.Ident)
	return ok && id.Name == "_"
}

// usedBeyondBlank reports whether name is read anywhere in body: not as the whole
// right-hand side of `_ = name`, and not as something being set or declared.
func usedBeyondBlank(body *ast.BlockStmt, name string) bool {
	set := map[*ast.Ident]bool{}
	ast.Inspect(body, func(n ast.Node) bool {
		switch s := n.(type) {
		case *ast.AssignStmt:
			for _, l := range s.Lhs {
				if id, ok := l.(*ast.Ident); ok {
					set[id] = true
				}
			}
			if len(s.Lhs) == 1 && len(s.Rhs) == 1 && isBlank(s.Lhs[0]) {
				if id, ok := s.Rhs[0].(*ast.Ident); ok {
					set[id] = true // `_ = err` reads nothing
				}
			}
		case *ast.ValueSpec:
			for _, id := range s.Names {
				set[id] = true
			}
		}
		return true
	})
	used := false
	ast.Inspect(body, func(n ast.Node) bool {
		if id, ok := n.(*ast.Ident); ok && id.Name == name && !set[id] {
			used = true
		}
		return true
	})
	return used
}

// droppedDecodeErrors lists the Decode calls in body whose error is thrown away.
func droppedDecodeErrors(fset *token.FileSet, file string, body *ast.BlockStmt) []string {
	var out []string
	report := func(pos token.Pos) {
		out = append(out, fset.Position(pos).String())
	}
	ast.Inspect(body, func(n ast.Node) bool {
		switch s := n.(type) {
		case *ast.ExprStmt:
			if isDecodeCall(s.X) {
				report(s.Pos())
			}
		case *ast.GoStmt:
			if isDecodeCall(s.Call) {
				report(s.Pos())
			}
		case *ast.DeferStmt:
			if isDecodeCall(s.Call) {
				report(s.Pos())
			}
		case *ast.AssignStmt:
			if len(s.Rhs) != 1 || !isDecodeCall(s.Rhs[0]) || len(s.Lhs) != 1 {
				return true
			}
			if isBlank(s.Lhs[0]) {
				report(s.Pos())
				return true
			}
			if id, ok := s.Lhs[0].(*ast.Ident); ok && !usedBeyondBlank(body, id.Name) {
				report(s.Pos())
			}
		}
		return true
	})
	_ = file
	return out
}

// callsIn counts the calls in the sources that match, so a guard that finds nothing
// can say whether that is because nothing is wrong or because it looked at nothing.
func callsIn(files map[string]*ast.File, match func(ast.Expr) bool) int {
	n := 0
	for _, f := range files {
		ast.Inspect(f, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok && match(call) {
				n++
			}
			return true
		})
	}
	return n
}

// blindSpots says where the guard would pass whatever the code did: it counts the two
// kinds of call it checks separately, because the ordinary Decode calls are many and
// would keep one total positive after the helper was renamed (its callers then
// unseen). Each kind must be found at least once.
func blindSpots(files map[string]*ast.File) []string {
	var out []string
	if callsIn(files, isMethodDecode) == 0 {
		out = append(out, "no call to a method named Decode: the guard is looking at the wrong code")
	}
	if callsIn(files, isOptionalBodyCall) == 0 {
		out = append(out, "no call to "+optionalBodyHelper+": it was renamed or moved, and its callers are no "+
			"longer checked. Rename optionalBodyHelper with it")
	}
	return out
}

func TestRequestBodiesThatFailToDecodeAreRefused(t *testing.T) {
	fset, files := sources(t)
	require.Empty(t, blindSpots(files))
	var offenders []string
	for name, f := range files {
		for _, d := range f.Decls {
			if fn, ok := d.(*ast.FuncDecl); ok && fn.Body != nil {
				offenders = append(offenders, droppedDecodeErrors(fset, name, fn.Body)...)
			}
		}
	}
	sort.Strings(offenders)
	assert.Empty(t, offenders, "a body that fails to decode is refused with 400, except io.EOF "+
		"(no body at all): `if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF)`")
}

// The guard must see the shape in each way it claims to, and leave alone what is right.
func TestDecodeErrorGuardSeesTheShape(t *testing.T) {
	cases := map[string]struct {
		body  string
		wants int
	}{
		"blank":            {`_ = json.NewDecoder(r.Body).Decode(&b)`, 1},
		"a decoder kept":   {`dec := json.NewDecoder(r.Body); _ = dec.Decode(&b)`, 1},
		"as a statement":   {`json.NewDecoder(r.Body).Decode(&b)`, 1},
		"named then blank": {`err := json.NewDecoder(r.Body).Decode(&b); _ = err`, 1},
		"assigned again":   {`var err error; err = json.NewDecoder(r.Body).Decode(&b); _ = err`, 1},
		"in a closure":     {`f := func() { _ = json.NewDecoder(r.Body).Decode(&b) }; f()`, 1},
		"in a branch":      {`if ok { _ = json.NewDecoder(r.Body).Decode(&b) }`, 1},
		"two of them":      {`_ = json.NewDecoder(r.Body).Decode(&a); _ = json.NewDecoder(r.Body).Decode(&b)`, 2},
		"checked":          {`if err := json.NewDecoder(r.Body).Decode(&b); err != nil { return }`, 0},
		"checked but EOF": {
			`if err := json.NewDecoder(r.Body).Decode(&b); err != nil && !errors.Is(err, io.EOF) { return }`,
			0,
		},
		"named and used":   {`err := json.NewDecoder(r.Body).Decode(&b); if err != nil { return }`, 0},
		"named and passed": {`err := json.NewDecoder(r.Body).Decode(&b); fail(err)`, 0},
		"not a decoder":    {`_ = parse(x)`, 0},
		"under go":         {`go json.NewDecoder(r.Body).Decode(&b)`, 1},
		"under defer":      {`defer json.NewDecoder(r.Body).Decode(&b)`, 1},

		"helper, result ignored":      {`decodeOptionalBody(w, r, &b)`, 1},
		"helper, blank":               {`_ = decodeOptionalBody(w, r, &b)`, 1},
		"helper, named then blank":    {`ok := decodeOptionalBody(w, r, &b); _ = ok`, 1},
		"helper, assigned again":      {`var ok bool; ok = decodeOptionalBody(w, r, &b); _ = ok`, 1},
		"helper, under defer":         {`defer decodeOptionalBody(w, r, &b)`, 1},
		"helper, in a closure":        {`f := func() { decodeOptionalBody(w, r, &b) }; f()`, 1},
		"helper, in a branch":         {`if x { decodeOptionalBody(w, r, &b) }`, 1},
		"helper, checked":             {`if !decodeOptionalBody(w, r, &b) { return }`, 0},
		"helper, named and checked":   {`ok := decodeOptionalBody(w, r, &b); if !ok { return }`, 0},
		"helper, returned":            {`return decodeOptionalBody(w, r, &b)`, 0},
		"helper, in a condition list": {`if x && !decodeOptionalBody(w, r, &b) { return }`, 0},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			src := "package p\nfunc f() {\n" + c.body + "\n}\n"
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, "x.go", src, 0)
			require.NoError(t, err)
			fn, ok := f.Decls[0].(*ast.FuncDecl)
			require.True(t, ok)
			assert.Len(t, droppedDecodeErrors(fset, "x.go", fn.Body), c.wants)
		})
	}
}

// With nothing to read the guard would pass whatever the code did.
func TestDecodeErrorGuardNeedsSource(t *testing.T) {
	_, _, err := parseSources(t.TempDir())
	require.ErrorContains(t, err, "no source to check")
	assert.Len(t, blindSpots(map[string]*ast.File{}), 2, "with nothing to read, both kinds are missing")
}

// A rename of the helper must not slip past the guard: the ordinary Decode calls stay
// in the sources, so a single total would still be positive while the helper's callers,
// each dropping its result, went unseen.
func TestDecodeErrorGuardNoticesARenamedHelper(t *testing.T) {
	parse := func(src string) map[string]*ast.File {
		f, err := parser.ParseFile(token.NewFileSet(), "x.go", src, 0)
		require.NoError(t, err)
		return map[string]*ast.File{"x.go": f}
	}
	const decoder = "func a() { _ = json.NewDecoder(r.Body).Decode(&b) }\n"

	assert.Empty(t, blindSpots(parse("package p\n"+decoder+"func b() { decodeOptionalBody(w, r, &b) }")),
		"both kinds present: nothing to report")

	renamed := parse("package p\n" + decoder + "func b() { readOptionalBody(w, r, &b) }")
	require.Len(t, blindSpots(renamed), 1, "the helper's rename leaves the Decode calls positive and is still reported")
	assert.Contains(t, blindSpots(renamed)[0], optionalBodyHelper)
	// ...and the dropped result the rename hid is invisible to the per-call check, which is
	// why the count has to exist.
	assert.Empty(t, droppedDecodeErrors(token.NewFileSet(), "x.go", renamed["x.go"].Decls[1].(*ast.FuncDecl).Body))

	noDecoder := parse("package p\nfunc b() { decodeOptionalBody(w, r, &b) }")
	require.Len(t, blindSpots(noDecoder), 1)
	assert.Contains(t, blindSpots(noDecoder)[0], "Decode")
}
