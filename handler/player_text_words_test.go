package handler

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// The owner ruled (2026-12-08) that a player never reads "shield", and that
// "sheet" and "track" are kept out of the app too. "Shield", "sheet" and
// "track" are the rulebook's bookkeeping words, which the app never shows
// players; its word for a track is "ranking". Those words once reached players
// through server strings (the log, the error banner), and each one that came
// back would be a regression of a settled wording.
//
// This guard fails if a string literal in handler/ says "shield" or "sheet" as
// a whole word. It is singular only: the prologue's "sheets" JSON key is a
// legitimate identifier. It reads string literals only, so comments and
// identifiers (which are not player text) are never scanned. It does not
// check "token" or "track": both are legitimate in code (Shake-Up tokens, JSON
// keys such as "track"), so a word scan on them would be noise.
var forbiddenPlayerWords = regexp.MustCompile(`(?i)\b(shield|sheet)\b`)

// TestNoShieldOrSheetInGoStringLiterals walks the handler package's own
// non-test sources and fails, naming the file and line, if any string literal
// contains the word "shield" or "sheet".
func TestNoShieldOrSheetInGoStringLiterals(t *testing.T) {
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatalf("read handler dir: %v", err)
	}

	fset := token.NewFileSet()
	scanned := 0
	var offenders []string
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			continue
		}
		scanned++

		file, err := parser.ParseFile(fset, name, nil, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", name, err)
		}

		ast.Inspect(file, func(n ast.Node) bool {
			lit, ok := n.(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			// Resolve escapes before matching, so an escaped spelling can't slip
			// through; fall back to the raw form if a literal won't unquote.
			value := lit.Value
			if unq, err := strconv.Unquote(lit.Value); err == nil {
				value = unq
			}
			if word := forbiddenPlayerWords.FindString(value); word != "" {
				offenders = append(offenders, name+":"+strconv.Itoa(fset.Position(lit.Pos()).Line)+
					": string literal says \""+word+"\"")
			}
			return true
		})
	}

	if scanned == 0 {
		t.Fatal("scanned no handler source files — is the test running in handler/?")
	}
	assert.Empty(t, offenders, "players never read \"shield\" or \"sheet\" (the owner's ruling, 2026-12-08): "+
		"reword the string, and say \"ranking\" for a track")
}
