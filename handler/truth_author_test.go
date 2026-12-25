package handler

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// A truth's author is whoever typed it. It decides who may edit the truth
// (migration 090) and leaves the server nowhere (owner, 2026-12-13): the record's
// byline names the plan's preparer instead. GET /state, GET /rumors,
// truth.declared and truth.updated all marshal the row itself, so the row's own
// tags are what keep it in.
func TestATruthNeverCarriesItsAuthorOut(t *testing.T) {
	author := int64(987654)
	truth := dbgen.Truth{ID: 1, Text: "The hold is empty.", AuthorID: &author}

	for name, sent := range map[string]any{
		"listed":   []dbgen.Truth{truth},
		"declared": model.TruthDeclaredPayload{Truth: truth},
		"updated":  model.TruthUpdatedPayload{Truth: truth},
	} {
		raw, err := json.Marshal(sent)
		require.NoError(t, err)
		assert.Contains(t, string(raw), "The hold is empty.", name)
		assert.NotContains(t, string(raw), "author", name)
		assert.NotContains(t, string(raw), "987654", name)
	}
}
