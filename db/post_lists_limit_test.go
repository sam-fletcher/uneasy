package db

import (
	"go/ast"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// unlimitedPostLists are the :many queries the rule below would catch that take
// no LIMIT, each with why its answer can't grow with the chat.
var unlimitedPostLists = map[string]string{
	"ListGamePosts":             "every post of a game, for tests only (checked below)",
	"CreateSystemPosts":         "an insert: returns the posts it was given",
	"InsertPostMentions":        "an insert: returns the recipients it armed, at most the table's seats",
	"ListSceneSeats":            "one scene, a row per seat at the table",
	"ListPostMentions":          "one post's recipients: at most the table's seats",
	"CountUnreadPostsByAccount": "a count per seat of one account, not posts",
	"ListSceneEntries": "the Public Record's one-line summaries, not the chat: " +
		"a few for each of its rows",
	"ListGamesWithActivity": "a row per table asked for, with only the time of its newest post",
	"ListDueMentions": "pings waiting to be sent, not posts: the tick stamps them " +
		"(ClaimDueMentions), but for those it holds for quiet hours",
	"ClaimDueMentions": "returns the pings it was given to stamp",
	"ClaimRidingMentions": "returns the pings it stamps, each once ever: the unannounced ones of one " +
		"push's seats, none over 7 days old, which a check takes within a day or so",
}

var (
	sqlcHeader = regexp.MustCompile(`(?m)^-- name: (\w+) :(\w+)\s*$`)
	// A string literal, a block comment or a line comment, whichever starts first.
	sqlSkipped = regexp.MustCompile(`(?s)'[^']*'|/\*.*?\*/|--[^\n]*`)
	sqlParens  = regexp.MustCompile(`\([^()]*\)`)
	// A number or a required parameter. LIMIT ALL, LIMIT NULL and a sqlc.narg,
	// which may be NULL, limit nothing.
	sqlLimit   = regexp.MustCompile(`(?i)\bLIMIT\s+(\$\d|\d|sqlc\.arg\b)`)
	namesPosts = regexp.MustCompile(`(?i)\bscene_posts\b`)
)

// sqlcQuery is one query of queries/*.sql, its comments removed and its strings
// emptied, so that neither can pass for SQL.
type sqlcQuery struct{ file, name, command, text string }

func sqlcQueries(t *testing.T) []sqlcQuery {
	t.Helper()
	paths, err := filepath.Glob("queries/*.sql")
	require.NoError(t, err)
	require.Contains(t, paths, filepath.Join("queries", "posts.sql"), "is the test running from db/?")

	var queries []sqlcQuery
	for _, path := range paths {
		src, err := os.ReadFile(path)
		require.NoError(t, err)
		headers := sqlcHeader.FindAllSubmatchIndex(src, -1)
		for i, h := range headers {
			end := len(src)
			if i+1 < len(headers) {
				end = headers[i+1][0]
			}
			text := sqlSkipped.ReplaceAllStringFunc(string(src[h[1]:end]), func(skipped string) string {
				if strings.HasPrefix(skipped, "'") {
					return "''"
				}
				return " "
			})
			queries = append(queries, sqlcQuery{
				file: filepath.Base(path), name: string(src[h[2]:h[3]]),
				command: string(src[h[4]:h[5]]), text: text,
			})
		}
	}
	return queries
}

// outerSQL is a query with everything in brackets removed, so that a subquery's
// LIMIT can't stand for the query's own.
func outerSQL(text string) string {
	for sqlParens.MatchString(text) {
		text = sqlParens.ReplaceAllString(text, " ")
	}
	return text
}

// TestPostListQueriesTakeALimit fails a query that lists posts with no LIMIT. The
// chat is the one thing in a game that grows without bound, so an unlimited list
// grows with it (catchUpCap, handler/posts.go, has what that cost).
//
// It reads every :many query in queries/posts.sql, and in the other files each
// :many query that names scene_posts anywhere. The LIMIT must be the query's own,
// outside every bracket, so a UNION takes it after its last arm. A :one query is
// not read: one that folds posts into a single row (array_agg) passes.
func TestPostListQueriesTakeALimit(t *testing.T) {
	limited := 0
	unlimited := map[string]bool{}
	for _, q := range sqlcQueries(t) {
		if q.command != "many" || (q.file != "posts.sql" && !namesPosts.MatchString(q.text)) {
			continue
		}
		if sqlLimit.MatchString(outerSQL(q.text)) {
			limited++
			continue
		}
		unlimited[q.name] = true
		assert.Containsf(t, unlimitedPostLists, q.name, "%s in %s lists rows with no LIMIT. "+
			"Give it one, or add it to unlimitedPostLists with why its answer can't grow with the chat",
			q.name, q.file)
	}

	// A header or LIMIT pattern that stopped matching would pass everything.
	require.Positive(t, limited, "found no post list query with a LIMIT")
	for name := range unlimitedPostLists {
		assert.Truef(t, unlimited[name], "unlimitedPostLists names %s, which is no longer "+
			"an unlimited query: delete the entry", name)
	}

	scanned := eachGoFile(t, func(path string, file *ast.File) {
		if strings.HasSuffix(path, "_test.go") {
			return
		}
		ast.Inspect(file, func(n ast.Node) bool {
			// Any use, a method value as well as a call. The HTTP handler of the
			// same name is used bare, from its own package.
			if sel, ok := n.(*ast.SelectorExpr); ok {
				assert.NotEqualf(t, "ListGamePosts", sel.Sel.Name, "%s reads every post of a "+
					"game, which is for tests only: use a query with a LIMIT", path)
			}
			return true
		})
	})
	require.Positive(t, scanned, "found no Go files")
}
