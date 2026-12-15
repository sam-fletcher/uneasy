package db

import (
	"go/ast"
	"go/token"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestTransferAssetCallersGrantSecrets fails a function that changes an asset's
// owner (the TransferAsset query) and doesn't give the new one its secrets
// (grantSecretsOnTakeWrites, handler/asset_effects.go): that left new owners
// unable to read what they had just taken. takeAssetEffect does both and is the
// usual way to take an asset.
//
// Each function is counted on its own, a closure apart from the one around it,
// so the grant sits beside the transfer and inside the same transaction, and two
// transfers need two grants. A method value counts as a transfer. It counts, so
// it can't tell whether a grant names the right asset or player, or runs on every
// path.
func TestTransferAssetCallersGrantSecrets(t *testing.T) {
	transfers := 0
	eachGoFile(t, func(path string, file *ast.File) {
		if strings.HasSuffix(path, "_test.go") {
			return
		}
		for _, decl := range file.Decls {
			name := "a package-level value"
			if fn, ok := decl.(*ast.FuncDecl); ok {
				name = fn.Name.Name
			}
			check := func(unit ast.Node) {
				moved, granted := takeCalls(unit)
				transfers += moved
				assert.GreaterOrEqualf(t, granted, moved, "%s: %s uses TransferAsset %d time(s) "+
					"and calls grantSecretsOnTakeWrites %d: the new owner must learn the asset's "+
					"secrets (takeAssetEffect does both)", path, name, moved, granted)
			}
			// A declaration outside any function is a unit too.
			if gen, ok := decl.(*ast.GenDecl); ok && gen.Tok != token.IMPORT {
				check(gen)
			}
			ast.Inspect(decl, func(n ast.Node) bool {
				switch f := n.(type) {
				case *ast.FuncDecl:
					if f.Body != nil {
						check(f.Body)
					}
				case *ast.FuncLit:
					check(f.Body)
				}
				return true
			})
		}
	})
	// A renamed query would leave nothing to check.
	require.Positive(t, transfers, "found no TransferAsset call")
}

// takeCalls counts the transfers and the secret grants a function body makes
// itself, leaving its closures to be counted on their own.
func takeCalls(unit ast.Node) (moved, granted int) {
	ast.Inspect(unit, func(n ast.Node) bool {
		switch node := n.(type) {
		case *ast.FuncLit:
			return false
		case *ast.SelectorExpr:
			if node.Sel.Name == "TransferAsset" {
				moved++
			}
		case *ast.CallExpr:
			if f, ok := node.Fun.(*ast.Ident); ok && f.Name == "grantSecretsOnTakeWrites" {
				granted++
			}
		}
		return true
	})
	return moved, granted
}

var (
	writesAssets = regexp.MustCompile(`(?i)\b(UPDATE|INSERT\s+INTO)\s+(ONLY\s+)?(public\.)?"?assets\b"?`)
	// What can end a SET clause, or nest inside it. IS DISTINCT FROM is matched
	// so that its FROM isn't taken for the clause's end.
	setClauseMarks = regexp.MustCompile(`(?i)\(|\)|;|\bDISTINCT\s+FROM\b|\b(SET|WHERE|FROM|RETURNING)\b`)
	// owner_id as a SET target, alone or in a bracketed list of columns.
	setsOwner = regexp.MustCompile(`(?i)\bowner_id"?\s*=|\(([^()]*,)?\s*"?owner_id"?\s*(,[^()]*)?\)\s*=`)
)

// setClause is what follows the first SET of the statement that starts sql, up
// to the word or closing bracket that ends it; "" for a statement with none.
func setClause(sql string) string {
	depth, start := 0, -1
	for _, m := range setClauseMarks.FindAllStringIndex(sql, -1) {
		switch mark := strings.ToUpper(sql[m[0]:m[1]]); {
		case mark == "(":
			depth++
		case mark == ")" && depth > 0:
			depth--
		case depth > 0:
		case mark == "SET" && start < 0:
			start = m[1]
		case start >= 0 && (mark == ")" || mark == ";" || mark == "WHERE" || mark == "FROM" || mark == "RETURNING"):
			return sql[start:m[0]]
		case mark == ")" || mark == ";":
			return ""
		}
	}
	if start < 0 {
		return ""
	}
	return sql[start:]
}

// TestOnlyTransferAssetSetsAnAssetsOwner keeps the test above whole: it looks
// for TransferAsset by name, so a second query that set assets.owner_id would
// move an asset past it.
func TestOnlyTransferAssetSetsAnAssetsOwner(t *testing.T) {
	var setters []string
	for _, q := range sqlcQueries(t) {
		for _, at := range writesAssets.FindAllStringIndex(q.text, -1) {
			if setsOwner.MatchString(setClause(q.text[at[1]:])) {
				setters = append(setters, q.name)
			}
		}
	}
	assert.Equal(t, []string{"TransferAsset"}, setters, "the queries that set assets.owner_id: "+
		"move an asset with TransferAsset, or widen TestTransferAssetCallersGrantSecrets to the new one")
}
