//go:build integration

// handler/asset_news_integration_test.go — the server half of the blue dot on
// changed assets (migration 069, asset_news.go): which changes are recorded for
// whom, the player's own changes left out, a learned secret news to its learner
// alone, the two markers that clear it, and nothing before the Main Event.
//
// Seats: 0 is alice, 1 is bob, 2 is carol. Every change goes through a route as
// the player who makes it. The last tests drive real plan routes and check that
// whose change it is never depends on who clicked.

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

const (
	alice = 0
	bob   = 1
	carol = 2
)

type assetNewsHarness struct {
	t      *testing.T
	q      *dbgen.Queries
	tg     testGame
	router http.Handler
	tokens []string
}

func newAssetNewsHarness(t *testing.T) *assetNewsHarness {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	store := db.NewStore(pool)
	manager := hub.NewManager()

	tokens := make([]string, len(tg.Players))
	for i, p := range tg.Players {
		tok, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(context.Background(), dbgen.CreateSessionParams{Token: tok, AccountID: p.AccountID})
		require.NoError(t, err)
		tokens[i] = tok
	}

	r := chi.NewRouter()
	r.Use(appMiddleware.EnsureSession(q))
	r.Get("/api/tables/{id}/seen/assets", GetAssetNews(store))
	r.Put("/api/tables/{id}/seen/assets/{assetId}", MarkAssetSeen(store))
	r.Put("/api/tables/{id}/seen/retinues/{playerId}", MarkRetinueSeen(store))
	r.Post("/api/assets/{assetId}/marginalia", AddMarginalia(store, manager))
	r.Put("/api/assets/{assetId}/marginalia/{pos}", UpdateMarginalia(store, manager))
	r.Post("/api/assets/{assetId}/secrets", WriteSecret(store, manager))
	r.Post("/api/dev/take-asset", DevTakeAsset(store, manager))
	r.Post("/api/dev/tear-marginalia", DevTearMarginalia(store, manager))
	r.Post("/api/dev/tables/{id}/assets", DevCreateAsset(store, manager))
	return &assetNewsHarness{t: t, q: q, tg: tg, router: r, tokens: tokens}
}

func (h *assetNewsHarness) do(method string, seat int, path string, body any) (int, []byte) {
	h.t.Helper()
	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		require.NoError(h.t, err)
		rdr = bytes.NewReader(buf)
	}
	req := httptest.NewRequest(method, path, rdr)
	req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: h.tokens[seat]})
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	serveGuarded(h.t, h.router, rec, req)
	return rec.Code, rec.Body.Bytes()
}

func (h *assetNewsHarness) table(suffix string) string {
	return "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + suffix
}

func (h *assetNewsHarness) pid(seat int) int64 { return h.tg.Players[seat].ID }

type newsItem struct {
	ID           int64  `json:"id"`
	AssetID      int64  `json:"asset_id"`
	Kind         string `json:"kind"`
	MarginaliaID *int64 `json:"marginalia_id"`
	SecretID     *int64 `json:"secret_id"`
}

type newsResponse struct {
	News     []newsItem       `json:"news"`
	Retinues map[string]int64 `json:"retinues"`
}

func (h *assetNewsHarness) news(seat int) newsResponse {
	h.t.Helper()
	code, body := h.do(http.MethodGet, seat, h.table("/seen/assets"), nil)
	require.Equal(h.t, http.StatusOK, code, string(body))
	var out newsResponse
	require.NoError(h.t, json.Unmarshal(body, &out))
	return out
}

// kinds lists seat's unseen news on one asset as kind names, oldest first.
func (h *assetNewsHarness) kinds(seat int, assetID int64) []string {
	h.t.Helper()
	out := []string{}
	for _, n := range h.news(seat).News {
		if n.AssetID == assetID {
			out = append(out, n.Kind)
		}
	}
	return out
}

// createAsset makes an asset in seat's retinue through the dev route, as seat.
func (h *assetNewsHarness) createAsset(seat int, name string) dbgen.Asset {
	h.t.Helper()
	code, body := h.do(http.MethodPost, seat, "/api/dev/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/assets",
		map[string]any{"asset_type": "holding", "name": name, "marginalia": []string{"first note"}})
	require.Equal(h.t, http.StatusCreated, code, string(body))
	var out struct {
		Asset struct {
			ID int64 `json:"id"`
		} `json:"asset"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	a, err := h.q.GetAssetByID(context.Background(), out.Asset.ID)
	require.NoError(h.t, err)
	return a
}

func (h *assetNewsHarness) addNote(seat int, assetID int64, text string) int64 {
	h.t.Helper()
	code, body := h.do(
		http.MethodPost,
		seat,
		"/api/assets/"+strconv.FormatInt(assetID, 10)+"/marginalia",
		map[string]any{"text": text},
	)
	require.Equal(h.t, http.StatusCreated, code, string(body))
	var out struct {
		Marginalia struct {
			ID int64 `json:"id"`
		} `json:"marginalia"`
	}
	require.NoError(h.t, json.Unmarshal(body, &out))
	return out.Marginalia.ID
}

func (h *assetNewsHarness) writeSecret(seat int, assetID int64, text string) {
	h.t.Helper()
	code, body := h.do(
		http.MethodPost,
		seat,
		"/api/assets/"+strconv.FormatInt(assetID, 10)+"/secrets",
		map[string]any{"text": text},
	)
	require.Equal(h.t, http.StatusCreated, code, string(body))
}

// tear tears the note at position as seat (the breaker).
func (h *assetNewsHarness) tear(seat int, assetID int64, position int16) {
	h.t.Helper()
	code, body := h.do(http.MethodPost, seat, "/api/dev/tear-marginalia",
		map[string]any{"asset_id": assetID, "position": position, "player_id": h.pid(seat)})
	require.Equal(h.t, http.StatusOK, code, string(body))
}

// take moves the asset into seat's retinue, as seat.
func (h *assetNewsHarness) take(seat int, assetID int64) {
	h.t.Helper()
	code, body := h.do(http.MethodPost, seat, "/api/dev/take-asset",
		map[string]any{"asset_id": assetID, "player_id": h.pid(seat)})
	require.Equal(h.t, http.StatusOK, code, string(body))
}

// markAsset opens a card as seat. The route answers 204 with no body.
func (h *assetNewsHarness) markAsset(seat int, assetID, seenID int64) int {
	h.t.Helper()
	code, body := h.do(
		http.MethodPut,
		seat,
		h.table("/seen/assets/"+strconv.FormatInt(assetID, 10)),
		map[string]any{"seen_id": seenID},
	)
	if code == http.StatusNoContent {
		require.Empty(h.t, body, "the marker routes say nothing back")
	}
	return code
}

func (h *assetNewsHarness) markRetinue(seat int, ownerID, seenID int64) int {
	h.t.Helper()
	code, body := h.do(
		http.MethodPut,
		seat,
		h.table("/seen/retinues/"+strconv.FormatInt(ownerID, 10)),
		map[string]any{"seen_id": seenID},
	)
	if code == http.StatusNoContent {
		require.Empty(h.t, body, "the marker routes say nothing back")
	}
	return code
}

// storedCardMarker reads seat's stored marker for one card (0 when none).
func (h *assetNewsHarness) storedCardMarker(seat int, assetID int64) int64 {
	h.t.Helper()
	var seen int64
	err := harnessPool.QueryRow(context.Background(),
		`SELECT COALESCE((SELECT seen_news_id FROM player_asset_seen WHERE player_id = $1 AND asset_id = $2), 0)`,
		h.pid(seat), assetID).Scan(&seen)
	require.NoError(h.t, err)
	return seen
}

func (h *assetNewsHarness) setPhase(phase model.GamePhase) {
	h.t.Helper()
	_, err := harnessPool.Exec(
		context.Background(),
		`UPDATE games SET phase = $1 WHERE id = $2`,
		string(phase),
		h.tg.Game.ID,
	)
	require.NoError(h.t, err)
}

// A new asset is news to everyone but its creator, and its first note is part of
// it, not news of its own.
func TestAssetNews_CreatedIsNewToOthersOnly(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")

	require.Equal(t, []string{"arrived"}, h.kinds(alice, a.ID))
	require.Equal(t, []string{"arrived"}, h.kinds(carol, a.ID))
	require.Empty(t, h.kinds(bob, a.ID), "your own new asset is never new to you")
}

// An added note is news to everyone but its writer, and names the note.
func TestAssetNews_NoteAdded(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	for _, seat := range []int{alice, carol} {
		n := h.news(seat).News
		h.markAsset(seat, a.ID, n[len(n)-1].ID)
	}

	mID := h.addNote(bob, a.ID, "The cellars flood each spring.")

	for _, seat := range []int{alice, carol} {
		news := h.news(seat).News
		require.Len(t, news, 1)
		require.Equal(t, "note_added", news[0].Kind)
		require.Equal(t, a.ID, news[0].AssetID)
		require.NotNil(t, news[0].MarginaliaID)
		require.Equal(t, mID, *news[0].MarginaliaID)
		require.Nil(t, news[0].SecretID)
	}
	require.Empty(t, h.kinds(bob, a.ID), "your own note is never new to you")
}

// Editing a note is not news (the ruling counts adds and tears, not edits).
func TestAssetNews_EditIsNotNews(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	before := len(h.news(alice).News)

	code, body := h.do(
		http.MethodPut,
		bob,
		"/api/assets/"+strconv.FormatInt(a.ID, 10)+"/marginalia/1",
		map[string]any{"text": "reworded"},
	)
	require.Equal(t, http.StatusOK, code, string(body))

	require.Len(t, h.news(alice).News, before)
}

// alice tears bob's note: news to bob (above all: it is his asset) and carol, not
// to alice; and alice, who tore it, learns bob's secret, which is news to her
// alone. carol's news says nothing about it.
func TestAssetNews_TearAndTheSecretItTeaches(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	h.addNote(bob, a.ID, "second note")
	h.writeSecret(bob, a.ID, "The flooded cellar hides the old king's letters.")
	for _, seat := range []int{alice, bob, carol} {
		if n := h.news(seat).News; len(n) > 0 {
			h.markAsset(seat, a.ID, n[len(n)-1].ID)
		}
	}

	h.tear(alice, a.ID, 1)

	require.Equal(t, []string{"note_torn"}, h.kinds(bob, a.ID))
	require.Equal(t, []string{"note_torn"}, h.kinds(carol, a.ID), "a learned secret is nobody else's news")
	require.Equal(
		t,
		[]string{"secret_learned"},
		h.kinds(alice, a.ID),
		"your own tear isn't news; the secret it taught you is",
	)

	learned := h.news(alice).News[0]
	require.NotNil(t, learned.SecretID)
	require.Nil(t, learned.MarginaliaID)

	// Tearing again teaches nothing new: alice can already read it.
	h.tear(alice, a.ID, 2)
	require.Equal(t, []string{"secret_learned"}, h.kinds(alice, a.ID))
	require.Equal(
		t,
		[]string{"note_torn", "note_torn"},
		h.kinds(bob, a.ID),
		"the tear that destroys the asset counts too",
	)
}

// alice takes bob's asset: it is newly in her retinue, news to everyone, alice
// included although her own request made the take (a take is not something you
// write), and the secret she learns by it is news to her alone.
func TestAssetNews_TakeAndTheSecretItTeaches(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	h.writeSecret(bob, a.ID, "a secret of bob's")
	for _, seat := range []int{alice, carol} {
		n := h.news(seat).News
		h.markAsset(seat, a.ID, n[len(n)-1].ID)
	}

	h.take(alice, a.ID)

	require.Equal(t, []string{"arrived"}, h.kinds(bob, a.ID))
	require.Equal(t, []string{"arrived"}, h.kinds(carol, a.ID))
	require.Equal(t, []string{"arrived", "secret_learned"}, h.kinds(alice, a.ID),
		"a take is news to its receiver, whoever's click made it")
}

// A secret you wrote is one you could always read: taking the asset back
// teaches you nothing.
func TestAssetNews_OwnSecretIsNeverLearned(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(alice, "alice's holding")
	h.writeSecret(alice, a.ID, "alice's own secret")
	h.take(bob, a.ID)
	h.take(alice, a.ID)

	for _, n := range h.news(alice).News {
		require.NotEqual(t, "secret_learned", n.Kind, "alice wrote it")
	}
}

// A new secret nobody new can read lights nothing, for anyone.
func TestAssetNews_UnreadableSecretLightsNothing(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	before := map[int]int{}
	for _, seat := range []int{alice, bob, carol} {
		before[seat] = len(h.news(seat).News)
	}

	h.writeSecret(bob, a.ID, "hidden")

	for _, seat := range []int{alice, bob, carol} {
		require.Len(t, h.news(seat).News, before[seat])
	}
}

// Seek Answers and Liaise's share grant through GrantSecretVisibilityForAsset,
// and Spread Rumors' hidden source through AddSecretVisibility: each grant that
// lets a player read a secret for the first time is news to them alone, once.
func TestAssetNews_GrantQueriesRecordTheLearner(t *testing.T) {
	h := newAssetNewsHarness(t)
	ctx := context.Background()
	a := h.createAsset(bob, "bob's holding")
	h.writeSecret(bob, a.ID, "one")
	h.writeSecret(bob, a.ID, "two")

	require.NoError(
		t,
		h.q.GrantSecretVisibilityForAsset(
			ctx,
			dbgen.GrantSecretVisibilityForAssetParams{AssetID: a.ID, PlayerID: h.pid(carol)},
		),
	)
	require.Equal(t, []string{"arrived", "secret_learned", "secret_learned"}, h.kinds(carol, a.ID))
	require.NoError(
		t,
		h.q.GrantSecretVisibilityForAsset(
			ctx,
			dbgen.GrantSecretVisibilityForAssetParams{AssetID: a.ID, PlayerID: h.pid(carol)},
		),
	)
	require.Len(t, h.kinds(carol, a.ID), 3, "a grant that changes nothing is no news")
	require.Equal(t, []string{"arrived"}, h.kinds(alice, a.ID))

	secrets, err := h.q.ListSecretsByAsset(ctx, a.ID)
	require.NoError(t, err)
	require.NoError(
		t,
		h.q.AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{SecretID: secrets[0].ID, PlayerID: h.pid(alice)}),
	)
	require.Equal(t, []string{"arrived", "secret_learned"}, h.kinds(alice, a.ID))
	require.NoError(
		t,
		h.q.AddSecretVisibility(ctx, dbgen.AddSecretVisibilityParams{SecretID: secrets[0].ID, PlayerID: h.pid(bob)}),
	)
	require.Empty(t, h.kinds(bob, a.ID), "bob wrote it")
}

// Opening a card moves only the opener's marker for that card: the news goes for
// them, stays for everyone else, and stays on every other card. The marker
// never moves back and never passes the card's newest change.
func TestAssetNews_CardMarker(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	other := h.createAsset(bob, "bob's artifact")
	h.addNote(bob, a.ID, "second note")
	news := h.news(alice).News
	newest := news[len(news)-1].ID

	require.Equal(t, http.StatusNoContent, h.markAsset(alice, a.ID, newest+1000))
	stored := h.storedCardMarker(alice, a.ID)
	require.LessOrEqual(t, stored, newest, "clamped to the newest change")
	require.Empty(t, h.kinds(alice, a.ID))
	require.Equal(t, []string{"arrived"}, h.kinds(alice, other.ID), "another card keeps its dot")
	require.Equal(t, []string{"arrived", "note_added"}, h.kinds(carol, a.ID), "another player's dot is untouched")

	require.Equal(t, http.StatusNoContent, h.markAsset(alice, a.ID, 0))
	require.Equal(t, stored, h.storedCardMarker(alice, a.ID), "never moves back")

	// A change after the marker is news again.
	h.addNote(bob, a.ID, "third note")
	require.Equal(t, []string{"note_added"}, h.kinds(alice, a.ID))
}

// Opening a retinue moves the chip's marker and clears no card.
func TestAssetNews_RetinueMarker(t *testing.T) {
	h := newAssetNewsHarness(t)
	a := h.createAsset(bob, "bob's holding")
	news := h.news(alice).News
	newest := news[len(news)-1].ID

	require.Equal(t, http.StatusNoContent, h.markRetinue(alice, h.pid(bob), newest))

	got := h.news(alice)
	require.Equal(t, newest, got.Retinues[strconv.FormatInt(h.pid(bob), 10)])
	require.Equal(t, []string{"arrived"}, h.kinds(alice, a.ID), "the card keeps its own dot")
	require.Empty(t, h.news(carol).Retinues, "another player's chip markers are untouched")
}

// The markers refuse what isn't at this table.
func TestAssetNews_MarkersRejectOtherTables(t *testing.T) {
	h := newAssetNewsHarness(t)
	other := newTestGame(t, h.q, 2)
	assets, err := h.q.ListAssetsByOwner(context.Background(), other.Players[0].ID)
	require.NoError(t, err)
	require.NotEmpty(t, assets)

	require.Equal(t, http.StatusNotFound, h.markAsset(alice, assets[0].ID, 1))
	require.Equal(t, http.StatusNotFound, h.markRetinue(alice, other.Players[0].ID, 1))
}

// Nothing before the Main Event is news: assets and notes made in the Prologue
// would otherwise light every card on the Main Event's first row.
func TestAssetNews_NothingBeforeTheMainEvent(t *testing.T) {
	h := newAssetNewsHarness(t)
	h.setPhase(model.PhasePrologue)
	a := h.createAsset(bob, "bob's holding")
	h.addNote(bob, a.ID, "second note")
	h.writeSecret(bob, a.ID, "a secret")
	h.tear(alice, a.ID, 1)

	for _, seat := range []int{alice, bob, carol} {
		require.Empty(t, h.news(seat).News)
	}

	h.setPhase(model.PhaseMainEvent)
	h.addNote(bob, a.ID, "third note")
	require.Equal(t, []string{"note_added"}, h.kinds(alice, a.ID))
}

// A marker is clamped to the changes its own player could be shown, so pushing
// it past the end says nothing about anyone else's learned secret: alice's
// markers land where they would have if carol had learned nothing.
func TestAssetNews_MarkersSayNothingOfOthersSecrets(t *testing.T) {
	h := newAssetNewsHarness(t)
	ctx := context.Background()
	a := h.createAsset(bob, "bob's holding")
	h.writeSecret(bob, a.ID, "a secret of bob's")
	n := h.news(alice).News
	mine := n[len(n)-1].ID

	require.NoError(
		t,
		h.q.GrantSecretVisibilityForAsset(
			ctx,
			dbgen.GrantSecretVisibilityForAssetParams{AssetID: a.ID, PlayerID: h.pid(carol)},
		),
	)
	carols := h.news(carol).News
	require.Greater(t, carols[len(carols)-1].ID, mine, "carol learned something after alice's last change")

	require.Equal(t, http.StatusNoContent, h.markAsset(alice, a.ID, 1<<40))
	require.Equal(t, mine, h.storedCardMarker(alice, a.ID), "the card marker stops at alice's own news")

	require.Equal(t, http.StatusNoContent, h.markRetinue(alice, h.pid(bob), 1<<40))
	require.Equal(t, mine, h.news(alice).Retinues[strconv.FormatInt(h.pid(bob), 10)],
		"the chip marker, which GET returns, stops there too")
}

// unseenKinds reads a player's unseen news on one asset straight from the query,
// for the plan harness, which doesn't mount the news routes.
func unseenKinds(t *testing.T, h *planLifecycle, viewerIdx int, assetID int64) []string {
	t.Helper()
	rows, err := h.q.ListUnseenAssetNews(context.Background(), dbgen.ListUnseenAssetNewsParams{
		GameID: h.tg.Game.ID, ViewerID: h.tg.Players[viewerIdx].ID,
	})
	require.NoError(t, err)
	out := []string{}
	for _, r := range rows {
		if r.AssetID == assetID {
			out = append(out, r.Kind)
		}
	}
	return out
}

// Whose change a creation is never depends on who clicked. A made Spread
// Propaganda's artifact is created by the preparer (its CreatorID) whether the
// preparer writes it or a Make Demands perform-steps winner writes it in their
// place: either way it is news to the other two and never to the preparer.
func TestAssetNews_CreationIsTheCreatorsWhoeverClicks(t *testing.T) {
	for _, standIn := range []bool{false, true} {
		name := "the preparer writes it"
		if standIn {
			name = "a perform-steps winner writes it"
		}
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			ctx := context.Background()
			notes := "rabble-rousing"
			plan := h.prepare(PreparePlanRequest{PlanType: model.PlanSpreadPropaganda, PreparationNotes: &notes})
			require.NotNil(t, plan.RowNumber)
			h.jumpToRow(*plan.RowNumber)
			roll := h.resolveAndCast(plan.ID)
			require.NotNil(t, roll)
			h.forceRoll(roll.ID, makeOutcome, 0)

			preparerIdx := h.preparerIdxFor(plan.ID)
			writerIdx := preparerIdx
			if standIn {
				writerIdx = (preparerIdx + 1) % len(h.tg.Players)
				h.seedMadeDemand(writerIdx, plan.ID, game.DemandOptionWinners{
					game.DemandOptionPerformSteps: h.tg.Players[writerIdx].ID,
				})
			}
			code, body := h.post(writerIdx, "/api/plans/"+strconv.FormatInt(plan.ID, 10)+"/create-artifact",
				map[string]any{"narration": "Society shifts.", "name": "The Shift", "marginalia": []string{"a mark"}})
			require.Equalf(t, http.StatusOK, code, "create-artifact: %v", body)

			refreshed, err := h.q.GetPlanByID(ctx, plan.ID)
			require.NoError(t, err)
			sp := loadResolutionData(refreshed.ResolutionData).SpreadPropaganda
			require.NotNil(t, sp)
			require.NotNil(t, sp.ArtifactID)

			for i := range h.tg.Players {
				if i == preparerIdx {
					require.Emptyf(t, unseenKinds(t, h, i, *sp.ArtifactID), "seat %d created it", i)
				} else {
					require.Equalf(t, []string{"arrived"}, unseenKinds(t, h, i, *sp.ArtifactID), "seat %d", i)
				}
			}
		})
	}
}

// A take through a plan route is news to everyone, the receiver and the player
// whose click made it included: Spread Propaganda's give_peer, driven by the
// preparer, lights the gift for all three.
func TestAssetNews_TakeByAPlanIsNewsToAll(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, preparerIdx := spPrepareToMar(t, h)
	recipientIdx := (preparerIdx + 1) % len(h.tg.Players)
	gift := h.seedPeer(preparerIdx, "a gift")
	h.makeChoice(plan.ID, "mar", []string{"give_peer"})

	code, body := h.post(preparerIdx, "/api/plans/"+strconv.FormatInt(plan.ID, 10)+"/give-peer", map[string]any{
		"peer_asset_id": gift, "to_player_id": h.tg.Players[recipientIdx].ID,
	})
	require.Equalf(t, http.StatusOK, code, "give-peer: %v", body)

	for i := range h.tg.Players {
		require.Containsf(t, unseenKinds(t, h, i, gift), "arrived", "seat %d", i)
	}
}
