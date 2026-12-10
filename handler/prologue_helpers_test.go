//go:build integration

package handler

// prologue_helpers_test.go — what the Prologue integration tests share: the router they
// serve (the deployed one, mountedRouter), a session per player, JSON requests as a player,
// and the paths of the Prologue routes. One copy, so a change to how a request is signed or
// a path is spelled is made once.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// sessionCookie creates a fresh session for actor and returns its token. It
// asserts, so call it on the test goroutine.
func sessionCookie(t *testing.T, q *dbgen.Queries, actor dbgen.Player) string {
	t.Helper()
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = q.CreateSession(context.Background(), dbgen.CreateSessionParams{Token: tok, AccountID: actor.AccountID})
	require.NoError(t, err)
	return tok
}

// postJSON authenticates as actor (a fresh session cookie per call, mirroring
// the other prologue integration tests) and POSTs body as JSON.
func postJSON(
	t *testing.T, q *dbgen.Queries, router http.Handler, path string, actor dbgen.Player, body any,
) *httptest.ResponseRecorder {
	t.Helper()
	tok := sessionCookie(t, q, actor)
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	return sendJSON(t, router, path, tok, raw)
}

// sendJSON POSTs raw as the player holding session token tok. It asserts
// nothing itself, so a goroutine may call it.
func sendJSON(t boardT, router http.Handler, path, tok string, raw []byte) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: tok})
	rec := httptest.NewRecorder()
	serveGuarded(t, router, rec, req)
	return rec
}

// getAs GETs path as actor through router.
func getAs(
	t *testing.T,
	q *dbgen.Queries,
	router http.Handler,
	path string,
	actor dbgen.Player,
) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: sessionCookie(t, q, actor)})
	rr := httptest.NewRecorder()
	router.ServeHTTP(rr, req)
	return rr
}

// seedNPlayers makes a prologue game with n players (and a main character each).
func seedNPlayers(t *testing.T, q *dbgen.Queries, label string, n int) (dbgen.Game, []dbgen.Player, []dbgen.Asset) {
	t.Helper()
	ctx := context.Background()
	game, p, mc := seedProloguePlayer(t, q, label)
	players, mcs := []dbgen.Player{p}, []dbgen.Asset{mc}
	for i := 2; i <= n; i++ {
		acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
			Username: fmt.Sprintf("%s-%d-%s", label, i, game.JoinCode), PasswordHash: "x",
		})
		require.NoError(t, err)
		pl, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
			GameID: game.ID, DisplayName: fmt.Sprintf("Seat %d", i), AccountID: acct.ID,
		})
		require.NoError(t, err)
		a, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID: game.ID, OwnerID: pl.ID, CreatorID: pl.ID, AssetType: "peer", Name: "Peer", IsMainCharacter: true,
		})
		require.NoError(t, err)
		players, mcs = append(players, pl), append(mcs, a)
	}
	return game, players, mcs
}

func donePath(gameID int64) string {
	return "/api/tables/" + strconv.FormatInt(gameID, 10) + "/prologue/done"
}

func commitHeartsPath(gameID int64) string {
	return "/api/tables/" + strconv.FormatInt(gameID, 10) + "/prologue/committed-hearts"
}

func closingReadyPath(gameID int64) string {
	return "/api/tables/" + strconv.FormatInt(gameID, 10) + "/prologue/closing-ready"
}

func extraPeerPath(gameID int64) string {
	return "/api/tables/" + strconv.FormatInt(gameID, 10) + "/prologue/extra-peer"
}
