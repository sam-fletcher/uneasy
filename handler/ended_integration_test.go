//go:build integration

// Once a game has ended nothing in it changes (ended.go). Each write a finished game
// refuses is driven through the served routes: it lands in the Main Event and the
// Shake-Up, is refused at the end, and is refused too when it was already waiting while
// the game ended. The Shake-Up commit's own lock is here as well, since it is what those
// writes wait behind.

package handler

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/hub"
	"uneasy/model"
)

// endedWrite is one refused write, sent as the seat that owns what it changes.
type endedWrite struct {
	name, method, path, body string
	landed                   int    // the answer while the game is being played
	refused                  string // the words at the end
}

// recordEdits are refused in the Shake-Up too: it is past every row, so nothing on the
// record is open in it.
var recordEdits = []string{"edit a law", "edit a rumor", "edit a truth"}

// endedWrites gives seat 0 one of everything the refused routes change.
func endedWrites(h *planLifecycle) []endedWrite {
	h.t.Helper()
	asset, _ := h.seedPeerWithMarginalia(0, "The Mirror")
	secret := h.seedSecret(asset, 0, "First words")
	game, me := h.tg.Game.ID, h.tg.Players[0].ID
	insert := func(query string) (id int64) {
		require.NoError(h.t, h.pool.QueryRow(context.Background(), query, game, me).Scan(&id))
		return id
	}
	law := insert(
		`INSERT INTO laws (game_id, text, signatory_id, display_order, text_author_id)
		 VALUES ($1, 'A law', $2, 1, $2) RETURNING id`,
	)
	rumor := insert(
		`INSERT INTO rumors (game_id, text, source_player_id, display_order, author_id)
		 VALUES ($1, 'A rumor', $2, 1, $2) RETURNING id`,
	)
	plan := createPlanOnRow(h.t, h.q, &h.tg.Game, &h.tg.Players[0], model.PlanSeekAnswers, model.CategoryKnowledge, 1)
	truth, err := h.q.CreateTruth(context.Background(), dbgen.CreateTruthParams{
		GameID: game, OriginPlanID: plan.ID, Text: "A truth", AuthorID: &me,
	})
	require.NoError(h.t, err)

	ended := errGameEnded.Msg
	assetPath := fmt.Sprintf("/api/assets/%d", asset)
	return []endedWrite{
		// First: a revision needs a secret nobody else reads, written on this row.
		{"revise a secret", http.MethodPut, fmt.Sprintf("%s/secrets/%d", assetPath, secret),
			`{"text":"Second words"}`, http.StatusOK,
			"A new row has started, so this secret can no longer be revised."},
		{"write a secret", http.MethodPost, assetPath + "/secrets", `{"text":"Another"}`, http.StatusCreated, ended},
		{
			"add a marginalia",
			http.MethodPost,
			assetPath + "/marginalia",
			`{"text":"A scar"}`,
			http.StatusCreated,
			ended,
		},
		{
			"reword a marginalia",
			http.MethodPut,
			assetPath + "/marginalia/1",
			`{"text":"Reworded"}`,
			http.StatusOK,
			ended,
		},
		{"rename an asset", http.MethodPut, assetPath, `{"name":"The Glass"}`, http.StatusOK, ended},
		{
			name: "edit a law", method: http.MethodPatch, path: fmt.Sprintf("/api/laws/%d", law),
			body: `{"text":"A new law"}`, landed: http.StatusOK, refused: ended,
		},
		{
			name: "edit a rumor", method: http.MethodPatch, path: fmt.Sprintf("/api/rumors/%d", rumor),
			body: `{"text":"A new rumor"}`, landed: http.StatusOK, refused: ended,
		},
		{
			name: "edit a truth", method: http.MethodPatch, path: fmt.Sprintf("/api/truths/%d", truth.ID),
			body: `{"text":"A new truth"}`, landed: http.StatusOK, refused: ended,
		},
		{"add a record entry", http.MethodPost, fmt.Sprintf("/api/tables/%d/rows/1/summary", game),
			`{"body":"And then"}`, http.StatusCreated, ended},
	}
}

func (h *planLifecycle) setPhase(phase model.GamePhase) {
	h.t.Helper()
	require.NoError(h.t, h.q.SetGamePhase(context.Background(),
		dbgen.SetGamePhaseParams{ID: h.tg.Game.ID, Phase: phase}))
}

// record is everything the refused writes could change, and the log.
func (h *planLifecycle) record() string {
	h.t.Helper()
	var out string
	require.NoError(h.t, h.pool.QueryRow(context.Background(), `
		SELECT concat_ws(' | ',
		  (SELECT count(*) FROM scene_posts WHERE game_id = $1),
		  (SELECT string_agg(name, ',' ORDER BY id) FROM assets WHERE game_id = $1),
		  (SELECT string_agg(m.position || m.text, ',' ORDER BY m.id)
		     FROM marginalia m JOIN assets a ON a.id = m.asset_id WHERE a.game_id = $1),
		  (SELECT string_agg(s.text, ',' ORDER BY s.id)
		     FROM secrets s JOIN assets a ON a.id = s.asset_id WHERE a.game_id = $1),
		  (SELECT string_agg(text, ',' ORDER BY id) FROM laws WHERE game_id = $1),
		  (SELECT string_agg(text, ',' ORDER BY id) FROM rumors WHERE game_id = $1),
		  (SELECT string_agg(text, ',' ORDER BY id) FROM truths WHERE game_id = $1),
		  (SELECT count(*) FROM scene_entries WHERE game_id = $1),
		  (SELECT count(*) FROM move_requests))`, h.tg.Game.ID).Scan(&out))
	return out
}

// sendingWrite is w as a call a test can fire on another goroutine.
func sendingWrite(h *planLifecycle, seat int, w endedWrite) func() (int, map[string]any) {
	return func() (int, map[string]any) { return h.send(seat, w.method, w.path, "", w.body) }
}

func TestEndedGame_EachWriteLandsInPlayAndIsRefusedAtTheEnd(t *testing.T) {
	for _, phase := range []model.GamePhase{model.PhaseMainEvent, model.PhaseShakeUp} {
		t.Run(string(phase), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			writes := endedWrites(h)
			h.setPhase(phase)
			for _, w := range writes {
				want := w.landed
				if phase == model.PhaseShakeUp && slices.Contains(recordEdits, w.name) {
					want = http.StatusConflict
				}
				code, body := h.send(0, w.method, w.path, "", w.body)
				assert.Equalf(t, want, code, "%s: %v", w.name, body)
			}
		})
	}
	t.Run("ended", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		writes := endedWrites(h)
		spare := h.seedPeer(0, "Spare")
		h.setPhase(model.PhaseEnded)
		table := h.manager.GetOrCreate(h.tg.Game.ID)
		watcher := hub.NewClient(table, nil, h.tg.Players[1], slog.Default())
		require.True(t, table.Register(watcher))
		before := h.record()

		writes = append(writes, endedWrite{
			name: "make a main character", method: http.MethodPut, path: fmt.Sprintf("/api/assets/%d", spare),
			body: `{"is_main_character":true}`, refused: errGameEnded.Msg,
		})
		for _, w := range writes {
			code, body := h.send(0, w.method, w.path, "", w.body)
			assert.Equalf(t, http.StatusConflict, code, "%s: %v", w.name, body)
			assert.Equalf(t, w.refused, body["error"], "%s", w.name)
		}
		assert.Equal(t, before, h.record(), "no row and no log line")
		for _, frame := range drainFrames(t, table, watcher) {
			// A connecting socket is sent who is here, whenever the hub gets to it.
			assert.Containsf(t, frame, `"type":"presence.`, "the table hears nothing")
		}
	})
}

// Every write was sent while the ending was still uncommitted, so a phase read without
// the lock would say the game is on. Each waits, and reads 'ended'.
func TestEndedGame_AWriteWaitingAsTheGameEndsIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	writes := endedWrites(h)
	calls := make([]func() (int, map[string]any), len(writes))
	for i, w := range writes {
		calls[i] = sendingWrite(h, 0, w)
	}
	before := h.record()

	got := heldWhile(t, h,
		fmt.Sprintf(`SELECT 1 FROM games WHERE id = %d FOR NO KEY UPDATE`, h.tg.Game.ID),
		func(tx pgx.Tx) {
			_, err := tx.Exec(context.Background(), `UPDATE games SET phase = 'ended' WHERE id = $1`, h.tg.Game.ID)
			require.NoError(t, err)
		},
		calls...)

	for i, w := range writes {
		assert.Equalf(t, http.StatusConflict, got[i].code, "%s: %v", w.name, got[i].body)
		assert.Equalf(t, w.refused, got[i].body["error"], "%s", w.name)
	}
	assert.Equal(t, before, h.record(), "no row and no log line")
}

// A second copy of a write that landed before the end is answered with what the first
// made; a new write is not.
func TestEndedGame_ARepeatOfAWriteThatLandedIsStillAnswered(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	asset := h.seedPeer(0, "The Mirror")
	moves := []string{"marginalia", "secrets"}
	send := func(move, key string) (int, map[string]any) {
		return h.send(0, http.MethodPost, fmt.Sprintf("/api/assets/%d/%s", asset, move), key, `{"text":"A scar"}`)
	}
	for _, move := range moves {
		code, body := send(move, repeatKeyFor[move])
		require.Equalf(t, http.StatusCreated, code, "%v", body)
	}
	h.setPhase(model.PhaseEnded)
	before := h.record()
	for _, move := range moves {
		code, body := send(move, repeatKeyFor[move])
		assert.Equalf(t, http.StatusOK, code, "%s, the same key: %v", move, body)
		for _, key := range []string{repeatKeyNew, ""} {
			code, body = send(move, key)
			assert.Equalf(t, http.StatusConflict, code, "%s, key %q: %v", move, key, body)
		}
	}
	assert.Equal(t, before, h.record())
}

var repeatKeyFor = map[string]string{"marginalia": repeatKey, "secrets": repeatKeyOther}

const repeatKeyNew = "4a2b8c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"

// ── The Shake-Up commit ──────────────────────────────────────────────────────

// openPowerSpend is a Shake-Up in its last act with one spend announced and nothing left
// to react to: the spender holds tokens and nobody else does, so a commit of the last
// token ends the game.
type openPowerSpend struct {
	h              *planLifecycle
	spender, owner int   // seats: who spends, and who holds the target before
	target         int64 // the asset the spend changes
	commit         func() (int, map[string]any)
}

// announcePowerSpend announces option as the last act's first actor, who holds tokens.
// The target is another seat's holding for a take, and the spender's own peer for the
// monarch's title.
func announcePowerSpend(t *testing.T, option string, tokens int16) openPowerSpend {
	t.Helper()
	ctx := context.Background()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	seeded := newShakeUpGame(t, q, 3,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending),
		gametest.WithShakeUpCategory(gamepkg.ShakeUpCategoryPower))
	manager := hub.NewManager()
	h := &planLifecycle{
		t: t, pool: pool, q: q, store: db.NewStore(pool), manager: manager,
		tg: testGame{Game: seeded.Game, Players: seeded.Players},
	}
	h.router = mountedRouter(h.store, manager)
	for _, p := range seeded.Players {
		token, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(ctx, dbgen.CreateSessionParams{Token: token, AccountID: p.AccountID})
		require.NoError(t, err)
		h.tokens = append(h.tokens, token)
	}

	out := openPowerSpend{h: h, spender: 2, owner: 0}
	_, err := q.AddShakeUpTokens(ctx,
		dbgen.AddShakeUpTokensParams{ID: seeded.Players[out.spender].ID, ShakeUpTokens: tokens})
	require.NoError(t, err)
	want, ownerID := model.AssetHolding, seeded.Players[out.owner].ID
	body := map[string]any{"option_key": option}
	if option == gamepkg.ShakeUpOptClaimTitle {
		want, ownerID, out.owner = model.AssetPeer, seeded.Players[out.spender].ID, out.spender
		body["target_title_id"] = gamepkg.TitleMonarch
	}
	assets, err := q.ListAssetsByOwner(ctx, ownerID)
	require.NoError(t, err)
	for _, a := range assets {
		if a.AssetType == want {
			out.target = a.ID
		}
	}
	require.NotZero(t, out.target)
	body["target_asset_id"] = out.target

	table := fmt.Sprintf("/api/tables/%d/shake-up", seeded.Game.ID)
	code, resp := h.post(out.spender, table+"/spend", body)
	require.Equalf(t, http.StatusOK, code, "%v", resp)
	spend := asInt64(t, asMap(t, resp, "spend")["id"])
	out.commit = sending(h, out.spender, table+"/commit", map[string]any{"spend_id": spend})
	return out
}

func (s openPowerSpend) holdTarget() string {
	return fmt.Sprintf(`SELECT 1 FROM assets WHERE id = %d FOR UPDATE`, s.target)
}

func (s openPowerSpend) rename() func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return s.h.send(s.owner, http.MethodPut, fmt.Sprintf("/api/assets/%d", s.target), "", `{"name":"Renamed"}`)
	}
}

func (s openPowerSpend) asset(t *testing.T) dbgen.Asset {
	t.Helper()
	a, err := s.h.q.GetAssetByID(context.Background(), s.target)
	require.NoError(t, err)
	return a
}

// The commit takes the games row before it touches an asset. While another transaction
// holds that row SHARE, as a content write does, the commit waits and the asset it is
// about to change is still free.
func TestShakeUpCommit_TakesTheGameBeforeItsEffects(t *testing.T) {
	for _, c := range []struct {
		name, option string
		tokens       int16
		phase        model.GamePhase
	}{
		{"the take that ends the game", gamepkg.ShakeUpOptTakeHolding, 1, model.PhaseEnded},
		// The claim updates the games row itself, after stamping the peer.
		{"a monarch claim with tokens left", gamepkg.ShakeUpOptClaimTitle, 2, model.PhaseShakeUp},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := announcePowerSpend(t, c.option, c.tokens)
			got := heldWhile(t, s.h,
				fmt.Sprintf(`SELECT 1 FROM games WHERE id = %d FOR SHARE`, s.h.tg.Game.ID),
				func(pgx.Tx) {
					require.Equal(t, 1, lockWaiters(t, s.h), "the commit waits")
					_, err := s.h.pool.Exec(context.Background(),
						`SELECT 1 FROM assets WHERE id = $1 FOR UPDATE NOWAIT`, s.target)
					require.NoError(t, err, "and holds nothing of the asset yet")
				},
				s.commit)
			require.Equalf(t, http.StatusOK, got[0].code, "%v", got[0].body)
			game, err := s.h.q.GetGameByID(context.Background(), s.h.tg.Game.ID)
			require.NoError(t, err)
			assert.Equal(t, c.phase, game.Phase)
		})
	}
}

// A rename of the asset the last spend takes, sent on either side of that commit: one
// waits for the other, and neither is failed by a deadlock.
func TestShakeUpCommit_ARenameAndTheLastCommitDoNotDeadlock(t *testing.T) {
	t.Run("the commit is first", func(t *testing.T) {
		s := announcePowerSpend(t, gamepkg.ShakeUpOptTakeHolding, 1)
		before := s.asset(t).Name
		got := heldWhile(t, s.h, s.holdTarget(), nil, s.commit, s.rename())
		require.Equalf(t, http.StatusOK, got[0].code, "the commit: %v", got[0].body)
		require.Equalf(t, http.StatusConflict, got[1].code, "the rename: %v", got[1].body)
		assert.Equal(t, errGameEnded.Msg, got[1].body["error"])
		assert.Equal(t, before, s.asset(t).Name)
	})
	t.Run("the rename is first", func(t *testing.T) {
		s := announcePowerSpend(t, gamepkg.ShakeUpOptTakeHolding, 1)
		got := heldWhile(t, s.h, s.holdTarget(), nil, s.rename(), s.commit)
		require.Equalf(t, http.StatusOK, got[0].code, "the rename: %v", got[0].body)
		require.Equalf(t, http.StatusOK, got[1].code, "the commit: %v", got[1].body)
		a := s.asset(t)
		assert.Equal(t, "Renamed", a.Name)
		assert.Equal(t, s.h.tg.Players[s.spender].ID, a.OwnerID)
	})
}

// The asset is taken while the owner's writes wait behind the commit that takes it. Each
// was sent by the owner of the time, and none lands.
func TestShakeUpCommit_AWriteQueuedBehindATakeIsRefused(t *testing.T) {
	s := announcePowerSpend(t, gamepkg.ShakeUpOptTakeHolding, 2)
	assetPath := fmt.Sprintf("/api/assets/%d", s.target)
	writes := []endedWrite{
		{name: "rename", method: http.MethodPut, path: assetPath, body: `{"name":"Renamed"}`},
		{name: "add", method: http.MethodPost, path: assetPath + "/marginalia", body: `{"text":"A scar"}`},
		{name: "reword", method: http.MethodPut, path: assetPath + "/marginalia/1", body: `{"text":"Reworded"}`},
		{name: "secret", method: http.MethodPost, path: assetPath + "/secrets", body: `{"text":"Hidden"}`},
	}
	calls := []func() (int, map[string]any){s.commit}
	for _, w := range writes {
		calls = append(calls, sendingWrite(s.h, s.owner, w))
	}
	name := s.asset(t).Name

	got := heldWhile(t, s.h, s.holdTarget(), nil, calls...)

	require.Equalf(t, http.StatusOK, got[0].code, "the commit: %v", got[0].body)
	for i, w := range writes {
		assert.Equalf(t, http.StatusForbidden, got[i+1].code, "%s: %v", w.name, got[i+1].body)
	}
	assert.Equal(t, name, s.asset(t).Name)
	assert.Zero(t, s.h.countWhere(
		`SELECT count(*) FROM marginalia WHERE asset_id = $1 AND text IN ('A scar', 'Reworded')`, s.target))
	assert.Zero(t, s.h.countWhere(`SELECT count(*) FROM secrets WHERE asset_id = $1`, s.target))
}
