//go:build integration

package handler

// Revising a secret (owner, 2026-12-12): only by its writer, while they still own
// the asset, while no other player can read it, while the game is still on the
// row it was written on, and before the game ends. Each condition has a refusal
// here and the new text is followed everywhere another player could see it.

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

const (
	writtenText = "poisoned the old king"
	revisedText = "only watched him drink it"
)

// The only two lines a lapsed window is refused with, and the owner refusal a
// note edit gives too.
const (
	learnedLine = "Someone has learned this secret, so it can no longer be revised."
	newRowLine  = "A new row has started, so this secret can no longer be revised."
	notOwnLine  = "you do not own this asset"
)

// secretRig is a game with one asset of player 0's carrying one secret they wrote.
type secretRig struct {
	*assetHarness

	assetID  int64
	secretID int64
}

func newSecretRig(t *testing.T, players int) *secretRig {
	t.Helper()
	r := newBareSecretRig(t, players)
	r.secretID = r.write(0, r.assetID, writtenText)
	return r
}

// newBareSecretRig is newSecretRig before the secret is written, for tests that
// set the phase and row first.
func newBareSecretRig(t *testing.T, players int) *secretRig {
	t.Helper()
	h := newAssetHarness(t, players)
	code, body := h.do("POST", 0, h.tablePath(), map[string]any{
		"asset_type": "peer", "name": "The Confessor", "marginalia": []string{"keeps counsel"},
	})
	require.Equalf(t, http.StatusCreated, code, "%v", body)
	return &secretRig{assetHarness: h, assetID: assetIDFromBody(t, body)}
}

func (r *secretRig) write(idx int, assetID int64, text string) int64 {
	r.t.Helper()
	code, body := r.do("POST", idx, assetPath(assetID, "/secrets"), map[string]any{"text": text})
	require.Equalf(r.t, http.StatusCreated, code, "%v", body)
	secret, ok := body["secret"].(map[string]any)
	require.True(r.t, ok)
	return int64(secret["id"].(float64))
}

func (r *secretRig) path() string {
	return assetPath(r.assetID, "/secrets/"+strconv.FormatInt(r.secretID, 10))
}

func (r *secretRig) revise(idx int, text string) (int, map[string]any) {
	r.t.Helper()
	return r.do("PUT", idx, r.path(), map[string]any{"text": text})
}

// stored is the secret's text and written_row as the database has them.
func (r *secretRig) stored() (string, *int16) {
	r.t.Helper()
	var text string
	var row *int16
	require.NoError(r.t, r.pool.QueryRow(context.Background(),
		`SELECT text, written_row FROM secrets WHERE id = $1`, r.secretID).Scan(&text, &row))
	return text, row
}

// revisable reads the flag from both visible-secrets responses, as player idx,
// and requires them to agree.
func (r *secretRig) revisable(idx int) bool {
	r.t.Helper()
	read := func(path string) bool {
		code, body := r.do("GET", idx, path, nil)
		require.Equalf(r.t, http.StatusOK, code, "%v", body)
		for _, raw := range body["secrets"].([]any) {
			s := raw.(map[string]any)
			if int64(s["id"].(float64)) == r.secretID {
				flag, ok := s["revisable"].(bool)
				require.Truef(r.t, ok, "no revisable flag in %v", s)
				return flag
			}
		}
		require.FailNowf(r.t, "secret not visible", "player %d at %s", idx, path)
		return false
	}
	byAsset := read(assetPath(r.assetID, "/secrets"))
	byGame := read("/api/tables/" + strconv.FormatInt(r.tg.Game.ID, 10) + "/secrets/visible")
	require.Equal(r.t, byAsset, byGame, "the two visible-secrets responses disagree")
	return byAsset
}

// refused requires a revision by idx to be turned down with exactly want, and to
// change nothing.
func (r *secretRig) refused(idx, status int, want string) {
	r.t.Helper()
	before, _ := r.stored()
	code, body := r.revise(idx, revisedText)
	require.Equalf(r.t, status, code, "%v", body)
	assert.Equal(r.t, want, body["error"])
	after, _ := r.stored()
	assert.Equal(r.t, before, after, "a refused revision changes nothing")
}

// postCount counts the chat posts with a system code.
func (r *secretRig) postCount(code string) int {
	r.t.Helper()
	posts, err := r.q.ListGamePosts(context.Background(), r.tg.Game.ID)
	require.NoError(r.t, err)
	n := 0
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == code {
			n++
		}
	}
	return n
}

func TestReviseSecret_WriterRevisesAndNobodyElseHearsTheWords(t *testing.T) {
	r := newSecretRig(t, 2)
	frames := captureFrames(t, r.manager, r.tg.Game.ID, r.tg.Players[1])
	require.True(t, r.revisable(0))

	code, body := r.revise(0, "  "+revisedText+"  ")
	require.Equalf(t, http.StatusOK, code, "%v", body)
	text, _ := r.stored()
	assert.Equal(t, revisedText, text)

	p := r.postBySystemCode("secret.revised")
	assert.Equal(t, model.SeverityTrace, p.Severity)
	// Stored bodies carry a mention token for the player and bold for the asset.
	assert.Equal(t, "@@"+itoa(r.tg.Players[0].ID)+"|"+r.tg.Players[0].DisplayName+
		"@@ revised a secret on **The Confessor**", p.Body)

	posts, err := r.q.ListGamePosts(context.Background(), r.tg.Game.ID)
	require.NoError(t, err)
	for _, post := range posts {
		assert.NotContains(t, post.Body, revisedText, "secret text leaked into the log")
		assert.NotContains(t, string(post.SystemData), revisedText, "secret text leaked into the log's data")
	}

	got := frames()
	all := strings.Join(got, "\n")
	assert.NotContains(t, all, revisedText, "secret text leaked to another player's socket")
	assert.NotContains(t, all, `"secret.created"`, "clients add one to secret_count on it")
	assert.NotContains(t, all, `"secret_id"`, "which hidden secret changed is not the table's to know")
	want := `"payload":{"asset_id":` + itoa(r.assetID) + `}`
	var revisedFrames []string
	for _, f := range got {
		if strings.Contains(f, `"type":"secret.revised"`) {
			revisedFrames = append(revisedFrames, f)
		}
	}
	require.Len(t, revisedFrames, 1)
	assert.Contains(t, revisedFrames[0], want, "the asset and nothing else")

	// The other player still reads nothing.
	code, body = r.do("GET", 1, assetPath(r.assetID, "/secrets"), nil)
	require.Equal(t, http.StatusOK, code)
	assert.Empty(t, body["secrets"])
}

func TestReviseSecret_SameWordsTellNobody(t *testing.T) {
	r := newSecretRig(t, 2)
	code, body := r.revise(0, writtenText)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	assert.Equal(t, 0, r.postCount("secret.revised"))
}

func TestReviseSecret_BlankIsRefused(t *testing.T) {
	r := newSecretRig(t, 2)
	code, body := r.revise(0, " \n\t ")
	require.Equalf(t, http.StatusBadRequest, code, "%v", body)
	text, _ := r.stored()
	assert.Equal(t, writtenText, text)
}

func TestReviseSecret_OverLengthIsRefused(t *testing.T) {
	r := newSecretRig(t, 2)
	code, body := r.revise(0, strings.Repeat("é", maxNarrativeLen+1))
	require.Equalf(t, http.StatusBadRequest, code, "%v", body)
	assert.Contains(t, body["error"], "at most")
	text, _ := r.stored()
	assert.Equal(t, writtenText, text)

	// The limit is in characters, not bytes.
	code, body = r.revise(0, strings.Repeat("é", maxNarrativeLen))
	require.Equalf(t, http.StatusOK, code, "%v", body)
}

func TestReviseSecret_OnlyItsWriter(t *testing.T) {
	r := newSecretRig(t, 2)
	r.refused(1, http.StatusForbidden, notOwnLine)

	// Not even the asset's new owner, who reads it.
	code, body := r.takeAsset(1, r.assetID)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	r.refused(1, http.StatusForbidden, "only the player who wrote a secret can revise it")
	assert.False(t, r.revisable(1), "the flag is the writer's alone")
}

func TestReviseSecret_NotOnAnotherAsset(t *testing.T) {
	r := newSecretRig(t, 2)
	_, body := r.do("POST", 0, r.tablePath(), map[string]any{
		"asset_type": "holding", "name": "The Keep", "marginalia": []string{"damp"},
	})
	other := assetIDFromBody(t, body)
	code, body := r.do("PUT", 0, assetPath(other, "/secrets/"+strconv.FormatInt(r.secretID, 10)),
		map[string]any{"text": revisedText})
	require.Equalf(t, http.StatusNotFound, code, "%v", body)
}

func TestReviseSecret_OnlyWhileTheWriterOwnsTheAsset(t *testing.T) {
	r := newSecretRig(t, 2)
	// The owner alone changes, with no grant, so this refusal is ownership's own.
	_, err := r.pool.Exec(context.Background(),
		`UPDATE assets SET owner_id = $2 WHERE id = $1`, r.assetID, r.tg.Players[1].ID)
	require.NoError(t, err)

	r.refused(0, http.StatusForbidden, notOwnLine)
	assert.False(t, r.revisable(0))
}

func TestReviseSecret_NotOnceSomeoneElseHasLearnedIt(t *testing.T) {
	r := newSecretRig(t, 2)
	// Player 1 breaks it, which grants them its secrets; the writer keeps the asset.
	code, body := r.tearMarginalia(1, r.assetID, 1)
	require.Equalf(t, http.StatusOK, code, "%v", body)

	r.refused(0, http.StatusConflict, learnedLine)
	assert.False(t, r.revisable(0))
}

// An owner who breaks their own asset is granted their own secrets: a visibility
// row, but nobody else's, so it doesn't lock them.
func TestReviseSecret_OwnBreakDoesNotLock(t *testing.T) {
	r := newSecretRig(t, 2)
	code, body := r.tearMarginalia(0, r.assetID, 1)
	require.Equalf(t, http.StatusOK, code, "%v", body)

	var rows int
	require.NoError(t, r.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM secret_visibility WHERE secret_id = $1 AND player_id = $2`,
		r.secretID, r.tg.Players[0].ID).Scan(&rows))
	require.Equal(t, 1, rows, "the break grants the breaker, who is the writer")

	assert.True(t, r.revisable(0))
	code, body = r.revise(0, revisedText)
	require.Equalf(t, http.StatusOK, code, "%v", body)
}

func TestReviseSecret_OnlyOnTheRowItWasWritten(t *testing.T) {
	r := newBareSecretRig(t, 2)
	r.setPhaseAndRow(model.PhaseMainEvent, 2)
	r.secretID = r.write(0, r.assetID, writtenText)
	_, row := r.stored()
	require.NotNil(t, row)
	assert.EqualValues(t, 2, *row)
	require.True(t, r.revisable(0))

	r.setPhaseAndRow(model.PhaseMainEvent, 3)
	r.refused(0, http.StatusConflict, newRowLine)
	assert.False(t, r.revisable(0))
}

func TestReviseSecret_BeforeTheMainEventCountsAsRow1(t *testing.T) {
	for _, phase := range []model.GamePhase{model.PhaseLobby, model.PhasePrologue} {
		t.Run(string(phase), func(t *testing.T) {
			r := newBareSecretRig(t, 2)
			r.setPhaseAndRow(phase, 0)
			r.secretID = r.write(0, r.assetID, writtenText)
			_, row := r.stored()
			require.NotNil(t, row)
			assert.EqualValues(t, 1, *row)
			assert.True(t, r.revisable(0), "still the %s", phase)

			r.setPhaseAndRow(model.PhaseMainEvent, 1)
			assert.True(t, r.revisable(0), "Row 1")
			code, body := r.revise(0, revisedText)
			require.Equalf(t, http.StatusOK, code, "%v", body)

			r.setPhaseAndRow(model.PhaseMainEvent, 2)
			r.refused(0, http.StatusConflict, newRowLine)
		})
	}
}

// The game ends with current_row still 14, so the row test alone would let a
// Shake-Up secret be revised afterwards.
func TestReviseSecret_ShakeUpIsOneWindowThatTheEndShuts(t *testing.T) {
	r := newBareSecretRig(t, 2)
	r.setPhaseAndRow(model.PhaseShakeUp, publicRecordRowCount+1)
	r.secretID = r.write(0, r.assetID, writtenText)
	require.True(t, r.revisable(0))
	code, body := r.revise(0, "a first go")
	require.Equalf(t, http.StatusOK, code, "%v", body)

	r.setPhaseAndRow(model.PhaseEnded, publicRecordRowCount+1)
	r.refused(0, http.StatusConflict, newRowLine)
	assert.False(t, r.revisable(0))
}

// Every way a writer who still owns the asset can lose the window is refused with
// one of the two lines: a grant has its own, and it wins when both have happened.
func TestReviseSecret_EveryLapseIsOneOfTwoLines(t *testing.T) {
	ctx := context.Background()
	const shakeUp = int16(publicRecordRowCount + 1)
	learn := func(r *secretRig) {
		require.NoError(t, r.q.AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{
			SecretID: r.secretID, PlayerID: r.tg.Players[1].ID,
		}))
	}
	cases := []struct {
		name      string
		writtenAt int16
		lapse     func(r *secretRig)
		want      string
	}{
		{"a later row", 2, func(r *secretRig) { r.setPhaseAndRow(model.PhaseMainEvent, 7) }, newRowLine},
		{"the Shake-Up beginning", publicRecordRowCount, func(r *secretRig) {
			r.setPhaseAndRow(model.PhaseShakeUp, shakeUp)
		}, newRowLine},
		{"the game ending", publicRecordRowCount, func(r *secretRig) {
			r.setPhaseAndRow(model.PhaseEnded, shakeUp)
		}, newRowLine},
		{"no row recorded", 2, func(r *secretRig) {
			_, err := r.pool.Exec(ctx, `UPDATE secrets SET written_row = NULL WHERE id = $1`, r.secretID)
			require.NoError(t, err)
		}, newRowLine},
		{"a grant", 2, learn, learnedLine},
		{"a grant and a later row", 2, func(r *secretRig) {
			learn(r)
			r.setPhaseAndRow(model.PhaseMainEvent, 3)
		}, learnedLine},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := newBareSecretRig(t, 2)
			r.setPhaseAndRow(model.PhaseMainEvent, c.writtenAt)
			r.secretID = r.write(0, r.assetID, writtenText)
			require.True(t, r.revisable(0))

			c.lapse(r)
			r.refused(0, http.StatusConflict, c.want)
			assert.False(t, r.revisable(0))
		})
	}
}

// The write field's limit is the server's: GET /state carries it, and so does
// row.advanced, from which clients move the row without reloading.
func TestSecretRevisableUntil_OnStateAndRowAdvance(t *testing.T) {
	r := newBareSecretRig(t, 2)
	limit := func() any {
		t.Helper()
		code, body := r.do("GET", 0, "/api/tables/"+strconv.FormatInt(r.tg.Game.ID, 10)+"/state", nil)
		require.Equalf(t, http.StatusOK, code, "%v", body)
		got, sent := body["secret_revisable_until"]
		require.True(t, sent, "the key is always sent")
		return got
	}
	r.setPhaseAndRow(model.PhaseMainEvent, 3)
	assert.Equal(t, "Row 4", limit())

	frames := captureFrames(t, r.manager, r.tg.Game.ID, r.tg.Players[1])
	code, body := r.do("POST", 0, "/api/dev/advance-row",
		map[string]any{"game_id": r.tg.Game.ID, "advance_to": 4})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	assert.Contains(t, strings.Join(frames(), "\n"), `"secret_revisable_until":"Row 5"`)

	r.setPhaseAndRow(model.PhaseShakeUp, publicRecordRowCount+1)
	assert.Nil(t, limit())
}

// A plan can grant a secret inside its own transaction. A revision that arrives
// while that transaction is open waits for it and is then refused, so it never
// lands just behind a grant.
func TestReviseSecret_WaitsForAGrantInFlight(t *testing.T) {
	r := newSecretRig(t, 2)
	ctx := context.Background()

	tx, err := r.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	require.NoError(t, r.q.WithTx(tx).AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{
		SecretID: r.secretID, PlayerID: r.tg.Players[1].ID,
	}))

	type reply struct {
		code int
		body map[string]any
	}
	done := make(chan reply, 1)
	go func() {
		code, body := r.revise(0, revisedText)
		done <- reply{code, body}
	}()

	// Commit once the revision is queued behind the grant's row lock. A revision
	// that doesn't queue has answered already, and fails below.
	var got *reply
	require.Eventually(t, func() bool {
		select {
		case rep := <-done:
			got = &rep
			return true
		default:
		}
		var waiting bool
		err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock')`).Scan(&waiting)
		return err == nil && waiting
	}, 10*time.Second, 5*time.Millisecond)
	require.Nil(t, got, "the revision answered while a grant was still uncommitted")
	require.NoError(t, tx.Commit(ctx))

	rep := <-done
	require.Equalf(t, http.StatusConflict, rep.code, "%v", rep.body)
	assert.Equal(t, learnedLine, rep.body["error"])
	text, _ := r.stored()
	assert.Equal(t, writtenText, text)
}

// Migration 082 gives row 1 to the secrets of games still in the lobby, the
// Prologue or Row 1, and leaves every other one unrevisable.
func TestMigration082_BackfillsOnlyGamesNotPastRow1(t *testing.T) {
	cases := []struct {
		phase model.GamePhase
		row   int16
		want  *int16
	}{
		{model.PhaseLobby, 0, new(int16(1))},
		{model.PhasePrologue, 0, new(int16(1))},
		{model.PhaseMainEvent, 1, new(int16(1))},
		{model.PhaseMainEvent, 2, nil},
		{model.PhaseShakeUp, publicRecordRowCount + 1, nil},
		{model.PhaseEnded, publicRecordRowCount + 1, nil},
	}
	for _, c := range cases {
		t.Run(string(c.phase)+"_"+strconv.Itoa(int(c.row)), func(t *testing.T) {
			r := newSecretRig(t, 2)
			r.setPhaseAndRow(c.phase, c.row)

			inSchemaBefore(t, r.pool, []string{"082_secret_revision"},
				func(tx pgx.Tx, _ *dbgen.Queries, ups []string) {
					applyAll(t, tx, ups)
					var got *int16
					require.NoError(t, tx.QueryRow(context.Background(),
						`SELECT written_row FROM secrets WHERE id = $1`, r.secretID).Scan(&got))
					assert.Equal(t, c.want, got)
				})
		})
	}
}
