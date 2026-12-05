package handler

import (
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// assetWriteQueries are the raw writes that make an asset change the blue dot
// counts (asset_news.go): a new asset, a new note, a tear, a destroy, a change
// of hands. A learned secret is recorded by the visibility queries themselves,
// so they are not listed.
var assetWriteQueries = []string{
	".CreateAsset(",
	".CreateAssetWithLinkedCard(",
	".CreateMarginalia(",
	".CreateTitleMarginalia(",
	".TearMarginalia(",
	".TransferAsset(",
	".DestroyAsset(",
}

// noAssetNewsFiles make those writes and record no news, each for a reason.
var noAssetNewsFiles = map[string]string{
	"prologue.go":         "Prologue only; nothing before the Main Event is news (migration 069)",
	"prologue_ranking.go": "Prologue only; nothing before the Main Event is news (migration 069)",
	"tables.go":           "a table's creation, in the lobby",
	"dev_crown.go":        "a dev shortcut that builds a board",
}

// TestAssetWritesRecordNews fails a handler file that changes an asset the way
// the blue dot counts and never calls recordAssetNews: a new route that takes,
// tears or adds a note would otherwise change a card with no dot to say so (the
// recurring "one path hardened, its sibling forgotten").
//
// It checks per file, not per call, so it does not catch every route: a file
// that records news once passes however many other writes it makes. It catches
// a new file of asset writes that records nothing; a second write added to a
// file that already records is the reviewer's to check.
func TestAssetWritesRecordNews(t *testing.T) {
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatalf("read handler dir: %v", err)
	}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			continue
		}
		if _, exempt := noAssetNewsFiles[name]; exempt {
			continue
		}
		src, err := os.ReadFile(name)
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		text := string(src)
		for _, q := range assetWriteQueries {
			if strings.Contains(text, q) {
				assert.Contains(
					t,
					text,
					"recordAssetNews(",
					"%s calls %s but records no asset news; call recordAssetNews beside it (asset_news.go), or add the file to noAssetNewsFiles with a reason",
					name,
					strings.Trim(q, ".("),
				)
				break
			}
		}
	}
}
