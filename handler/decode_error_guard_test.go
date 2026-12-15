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

// isDecodeCall reports whether e is a call whose failure the caller must act on: a
// method named Decode, or decodeOptionalBody.
func isDecodeCall(e ast.Expr) bool {
	call, ok := e.(*ast.CallExpr)
	if !ok {
		return false
	}
	switch fun := call.Fun.(type) {
	case *ast.SelectorExpr:
		return fun.Sel.Name == "Decode"
	case *ast.Ident:
		return fun.Name == "decodeOptionalBody"
	}
	return false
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

// decodeCallsIn counts the Decode calls in the sources, so a guard that finds nothing
// can say whether that is because nothing is wrong or because it looked at nothing.
func decodeCallsIn(files map[string]*ast.File) int {
	n := 0
	for _, f := range files {
		ast.Inspect(f, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok && isDecodeCall(call) {
				n++
			}
			return true
		})
	}
	return n
}

func TestRequestBodiesThatFailToDecodeAreRefused(t *testing.T) {
	fset, files := sources(t)
	require.Positive(t, decodeCallsIn(files), "the guard found no body being decoded: it is looking at the wrong code")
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
	assert.Zero(t, decodeCallsIn(map[string]*ast.File{}))
}
