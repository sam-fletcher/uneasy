package handler

// The guard for what respond.go promises: a 500 never carries an error's text, and
// logs its cause. A driver's error can name the database, its user and its host,
// and the client shows a response's `error` to the player (apiFetch).
//
// It reads the source of this package and the middleware, and holds each 500 to one
// of two doors, so there is no text to inspect once it is through:
//
//   - A 5xx status is named in respond.go and read_failed.go alone, as a name
//     (http.StatusInternalServerError, under any import alias) or as a number
//     outside a const declaration. Everything else answers through
//     respondInternalErr, respondHTTPErr, lookupStatus, failedStatus or failedErr,
//     which log the error and answer with words written at the call.
//   - The words given to respondInternalErr, failedStatus and failedErr are a string
//     literal, so an error can't be in them. failedStatus returns a bare status for
//     code that hands a status and a message back to be written, so the message
//     beside it has to be a literal too: it may sit only as an argument, a result or
//     a field, beside literals, nil, w and empty values, never kept in a variable.
//
// It does NOT see:
//   - 4xx answers. A 4xx built from err.Error() is the validators' own words; one
//     that a database error can reach is the tracker's (docs/work/next);
//   - a status that is computed, like http.StatusBadRequest+100, or a 5xx number inside
//     arithmetic or make (500 * time.Millisecond, make([]byte, 512), which are not
//     statuses and so are let through);
//   - text beside a status that is not a failedStatus call: `fmt.Sprintf("%v", err)`
//     given with `he.Status`, say, where the status comes from an httpError;
//   - the words allowed in wordsAllowed, which are matched by how they are written, so
//     a variable of the same name in the same file passes (plan_make_war_peace.go's
//     errMsg);
//   - lookupStatus's status held in a variable and written with an error's text;
//   - the game package's one 500, DecideMainCharacterChange's nil target, which the
//     handler never passes and which has no error to carry;
//   - cmd/server, which answers 503 and 429 with words of its own;
//   - the dev shortcuts, which production never mounts.
//
// It FAILS correct code that keeps a failedStatus in a variable: pass the call where
// the status is used.

import (
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// serverStatusNames is every http.Status* name for a 5xx.
var serverStatusNames = map[string]bool{
	"StatusInternalServerError":           true,
	"StatusNotImplemented":                true,
	"StatusBadGateway":                    true,
	"StatusServiceUnavailable":            true,
	"StatusGatewayTimeout":                true,
	"StatusHTTPVersionNotSupported":       true,
	"StatusVariantAlsoNegotiates":         true,
	"StatusInsufficientStorage":           true,
	"StatusLoopDetected":                  true,
	"StatusNotExtended":                   true,
	"StatusNetworkAuthenticationRequired": true,
}

// serverErrorHomes are the files that may name a 5xx: the helpers themselves.
var serverErrorHomes = map[string]bool{"respond.go": true, "read_failed.go": true}

// failureHelpers maps each helper that takes the player's words to the index of the
// argument that holds them.
var failureHelpers = map[string]int{"respondInternalErr": 2, "failedStatus": 1, "failedErr": 1}

// wordsAllowed lists the words that are not a literal but are still written in the
// source, never from an error. Keys are "<file>:<the words as written>".
var wordsAllowed = map[string]string{
	"laws_rumors.go:\"could not list \" + key":               "key is the tab's own name, given by ListLaws and ListRumors",
	"laws_rumors.go:\"could not list \" + extraKey":          "extraKey is the tab's own name, given by ListLaws and ListRumors",
	"laws_rumors.go:\"could not load \" + key + \" marker\"": "key is the tab's own name",
	"plan_make_war_peace.go:errMsg":                          "mwPeaceTally's own literals, set beside the error they come with",
}

// isWritten reports whether e is text or a value written where it stands: a
// literal, a concatenation of literals, nil, true, false, the response writer, or an
// empty composite literal.
func isWritten(e ast.Expr) bool {
	switch x := ast.Unparen(e).(type) {
	case *ast.BasicLit:
		return x.Kind == token.STRING || x.Kind == token.INT
	case *ast.BinaryExpr:
		return x.Op == token.ADD && isWritten(x.X) && isWritten(x.Y)
	case *ast.Ident:
		return x.Name == "nil" || x.Name == "true" || x.Name == "false" || x.Name == "w"
	case *ast.CompositeLit:
		return len(x.Elts) == 0
	}
	return false
}

// isStringLiteral reports whether e is a string literal or a concatenation of them.
func isStringLiteral(e ast.Expr) bool {
	switch x := ast.Unparen(e).(type) {
	case *ast.BasicLit:
		return x.Kind == token.STRING
	case *ast.BinaryExpr:
		return x.Op == token.ADD && isStringLiteral(x.X) && isStringLiteral(x.Y)
	}
	return false
}

// statusWriters are the calls that write the status they are given with the words
// beside it. failedStatus is an argument of these alone: handed to w.WriteHeader or
// kept for later, the words that follow are out of the guard's sight.
var statusWriters = map[string]bool{"respondErr": true, "respond": true, "httpErr": true}

// beside checks what sits beside the failedStatus call whose name is at the top of
// the path: the other arguments of a status writer, the results of a return, or the
// fields of a composite literal that is itself returned. A call anywhere else (a
// variable's value, an operand, a literal held in a variable and filled in later) has
// no beside, so it fails.
func (sc *serverErrorScan) beside(call *ast.CallExpr) bool {
	var siblings []ast.Expr
	switch p := sc.up(2).(type) {
	case *ast.CallExpr:
		if !statusWriters[calleeName(p)] {
			return false
		}
		siblings = p.Args
	case *ast.ReturnStmt:
		siblings = p.Results
	case *ast.KeyValueExpr:
		lit, ok := sc.up(3).(*ast.CompositeLit)
		if !ok {
			return false
		}
		above := 4
		if _, amp := sc.up(above).(*ast.UnaryExpr); amp {
			above++
		}
		if _, returned := sc.up(above).(*ast.ReturnStmt); !returned {
			return false
		}
		for _, el := range lit.Elts {
			if kv, ok := el.(*ast.KeyValueExpr); ok {
				siblings = append(siblings, kv.Value)
			} else {
				siblings = append(siblings, el)
			}
		}
	default:
		return false
	}
	for _, s := range siblings {
		if s != ast.Expr(call) && !isWritten(s) {
			return false
		}
	}
	return true
}

// serverErrorScan walks one file, keeping the path to the node it is at.
type serverErrorScan struct {
	fset      *token.FileSet
	file      string
	stack     []ast.Node
	offenders []string
}

func (sc *serverErrorScan) report(n ast.Node, what string) {
	sc.offenders = append(sc.offenders, sc.fset.Position(n.Pos()).String()+" "+what)
}

// up is the node n levels above the one being read (0 is that node).
func (sc *serverErrorScan) up(n int) ast.Node {
	if len(sc.stack) > n {
		return sc.stack[len(sc.stack)-1-n]
	}
	return nil
}

// ident reads a name: a 5xx status, or one of the helpers that must be called with
// words written at the call.
func (sc *serverErrorScan) ident(x *ast.Ident) {
	if serverStatusNames[x.Name] {
		sc.report(x, x.Name+": answer through respondInternalErr, respondHTTPErr or failedStatus")
	}
	idx, helper := failureHelpers[x.Name]
	if !helper {
		return
	}
	switch p := sc.up(1).(type) {
	case *ast.FuncDecl:
		// its definition
	case *ast.CallExpr:
		if p.Fun != ast.Expr(x) {
			sc.report(x, x.Name+" is passed as a value")
			return
		}
		sc.helperCall(x, p, idx)
	default:
		sc.report(x, x.Name+" is passed as a value")
	}
}

// helperCall reads a call of one of the helpers: its words, and what is beside it.
func (sc *serverErrorScan) helperCall(x *ast.Ident, call *ast.CallExpr, idx int) {
	if idx >= len(call.Args) {
		sc.report(x, x.Name+" has no words")
	} else if !isStringLiteral(call.Args[idx]) && wordsAllowed[sc.file+":"+types.ExprString(call.Args[idx])] == "" {
		sc.report(x, x.Name+"'s words are not a string literal")
	}
	if x.Name == "failedStatus" && !sc.beside(call) {
		sc.report(x, "failedStatus is not beside written words")
	}
}

// number reads a number written in the source: a 5xx outside a const declaration is a
// status, where a const is a limit (posts.go's page caps).
func (sc *serverErrorScan) number(x *ast.BasicLit) {
	if v, err := strconv.Atoi(x.Value); err != nil || v < 500 || v > 599 {
		return
	}
	for _, up := range sc.stack {
		if g, ok := up.(*ast.GenDecl); ok && g.Tok == token.CONST {
			return
		}
	}
	switch p := sc.up(1).(type) {
	case *ast.BinaryExpr:
		return // 500 * time.Millisecond: a size or a duration
	case *ast.CallExpr:
		if id, ok := p.Fun.(*ast.Ident); ok && (id.Name == "make" || id.Name == "new") {
			return // make([]byte, 512)
		}
	}
	sc.report(x, x.Value+": a 5xx status by number")
}

// serverErrorOffenders returns "<position> <what>" for every way file's source lets
// a 500 carry an error's text, or answer without logging its cause.
func serverErrorOffenders(fset *token.FileSet, file string, f *ast.File) []string {
	if serverErrorHomes[file] {
		return nil
	}
	sc := &serverErrorScan{fset: fset, file: file}
	ast.Inspect(f, func(n ast.Node) bool {
		if n == nil {
			sc.stack = sc.stack[:len(sc.stack)-1]
			return true
		}
		sc.stack = append(sc.stack, n)
		switch x := n.(type) {
		case *ast.Ident:
			sc.ident(x)
		case *ast.BasicLit:
			if x.Kind == token.INT {
				sc.number(x)
			}
		}
		return true
	})
	sort.Strings(sc.offenders)
	return sc.offenders
}

func TestNo500CarriesAnErrorsText(t *testing.T) {
	fset, files := sources(t)
	var offenders []string
	for name, f := range files {
		offenders = append(offenders, serverErrorOffenders(fset, name, f)...)
	}
	sort.Strings(offenders)
	assert.Empty(t, offenders, "a 500 answers through respondInternalErr, respondHTTPErr, lookupStatus, "+
		"failedStatus or failedErr (respond.go), with words written at the call: the error goes to the log, "+
		"since a driver's error can name the database, its user and its host")
}

// The guard must see each way a later change might get an error's text into a 500.
func TestServerErrorGuardSeesTheShape(t *testing.T) {
	cases := map[string]struct {
		body  string
		wants int
	}{
		"respondErr with err.Error()":  {`respondErr(w, http.StatusInternalServerError, err.Error())`, 1},
		"respondErr with words":        {`respondErr(w, http.StatusInternalServerError, "could not x")`, 1},
		"httpErr with a concatenation": {`return httpErr(http.StatusInternalServerError, "x: "+err.Error())`, 1},
		"returned with err.Error()": {
			`return nil, "x: " + err.Error(), http.StatusInternalServerError`, 1,
		},
		"a number":     {`return httpErr(500, err.Error())`, 1},
		"another 5xx":  {`respondErr(w, http.StatusBadGateway, err.Error())`, 1},
		"an alias":     {`respondErr(w, nethttp.StatusInternalServerError, err.Error())`, 1},
		"a dot import": {`respondErr(w, StatusInternalServerError, err.Error())`, 1},
		"a composite": {
			`return &httpError{Status: http.StatusInternalServerError, Msg: err.Error()}`, 1,
		},
		"kept in a variable":  {`status := http.StatusInternalServerError`, 1},
		"kept in a const":     {`const oops = http.StatusServiceUnavailable`, 1},
		"a number in a var":   {`status := 500`, 1},
		"a limit in a const":  {`const limit = 500`, 0},
		"a 4xx with the text": {`respondErr(w, http.StatusBadRequest, err.Error())`, 0},

		"words with the error":      {`respondInternalErr(w, r, "x: "+err.Error(), err)`, 1},
		"words formatted":           {`respondInternalErr(w, r, fmt.Sprintf("x: %v", err), err)`, 1},
		"words in a variable":       {`msg := err.Error(); respondInternalErr(w, r, msg, err)`, 1},
		"words, not a literal":      {`respondInternalErr(w, r, errMsg, err)`, 1},
		"words only":                {`respondInternalErr(w, r, "could not x", err)`, 0},
		"words in two literals":     {`respondInternalErr(w, r, "could not "+"x", err)`, 0},
		"the helper as a value":     {`f := respondInternalErr; f(w, r, err.Error(), err)`, 1},
		"the helper handed on":      {`run(respondInternalErr)`, 1},
		"failedErr with the error":  {`return failedErr(ctx, err.Error(), err)`, 1},
		"failedErr with words":      {`return failedErr(ctx, "could not x", err)`, 0},
		"respondHTTPErr":            {`respondHTTPErr(w, r, err)`, 0},
		"failedStatus beside text":  {`respondErr(w, failedStatus(ctx, "m", err), err.Error())`, 1},
		"failedStatus beside words": {`respondErr(w, failedStatus(ctx, "m", err), "m")`, 0},
		"failedStatus kept":         {`st := failedStatus(ctx, "m", err); respondErr(w, st, err.Error())`, 1},
		"failedStatus, text first":  {`return nil, err.Error(), failedStatus(ctx, "m", err)`, 1},
		"failedStatus returned":     {`return nil, "m", failedStatus(ctx, "m", err)`, 0},
		"failedStatus first":        {`return failedStatus(ctx, "m", err), "m"`, 0},
		"failedStatus, a zero value": {
			`return dbgen.Plan{}, nil, failedStatus(ctx, "m", err)`, 0,
		},
		"failedStatus in a field with text": {
			`return preparePlanValidation{Status: failedStatus(ctx, "m", err), ErrMsg: err.Error()}`, 1,
		},
		"failedStatus in a field with words": {
			`return preparePlanValidation{Status: failedStatus(ctx, "m", err), ErrMsg: "m"}`, 0,
		},
		"failedStatus in a map": {
			`respond(w, failedStatus(ctx, "m", err), map[string]string{"error": err.Error()})`, 1,
		},
		"failedStatus with a variable's words": {`return nil, msg, failedStatus(ctx, "m", err)`, 1},
		"failedStatus handed to WriteHeader": {
			`w.WriteHeader(failedStatus(ctx, "m", err)); w.Write([]byte(err.Error()))`, 1,
		},
		"failedStatus in a literal kept in a variable": {
			`v := preparePlanValidation{Status: failedStatus(ctx, "m", err), ErrMsg: "m"}; v.ErrMsg = err.Error(); return v`,
			1,
		},
		"failedStatus in a returned address": {
			`return &preparePlanValidation{Status: failedStatus(ctx, "m", err), ErrMsg: "m"}`, 0,
		},
		"failedStatus in httpErr":  {`return httpErr(failedStatus(ctx, "m", err), "m")`, 0},
		"a duration":               {`time.Sleep(500 * time.Millisecond)`, 0},
		"a buffer":                 {`buf := make([]byte, 512)`, 0},
		"a number beside a status": {`respondErr(w, 503, "m")`, 1},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, "x.go", "package p\nfunc f() {\n"+c.body+"\n}", 0)
			require.NoError(t, err)
			assert.Len(t, serverErrorOffenders(fset, "x.go", f), c.wants, strings.TrimSpace(c.body))
		})
	}
}

// The helpers' own files are the doors, so they are not read.
func TestServerErrorGuardLeavesTheHelpers(t *testing.T) {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "respond.go", "package p\nfunc f() { x := http.StatusInternalServerError }", 0)
	require.NoError(t, err)
	assert.Empty(t, serverErrorOffenders(fset, "respond.go", f))
	assert.Len(t, serverErrorOffenders(fset, "other.go", f), 1)
}
