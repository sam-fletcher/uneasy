//go:build integration

package handler

// Routes that only read, with one of their reads failing while the others
// succeed. Each answers 500 rather than 200 with what it did get: the client
// replaces what it shows with the answer, so a roll, its dice or an asset's
// notes missing from it would vanish from the screen with nothing said. The
// reads go to the real database except the one named query (failingQuery, in
// failed_read_integration_test.go).
//
// Beside each failure is the same request with every read working, so a case
// can't pass by asking for something that was never there.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// readRoute is one request sent as a seat at a table.
type readRoute struct {
	method, path, body string
	token              string
}

// send sends the request to the real router, with dbtx under the store's
// queries, and decodes a JSON answer.
func (rr readRoute) send(t *testing.T, pool *pgxpool.Pool, dbtx dbgen.DBTX) (int, map[string]any, string) {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), rr.method, rr.path, strings.NewReader(rr.body))
	req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: rr.token})
	w := httptest.NewRecorder()
	mountedRouter(&db.Store{Pool: pool, Q: dbgen.New(dbtx)}, hub.NewManager()).ServeHTTP(w, req)
	var decoded map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &decoded)
	return w.Code, decoded, w.Body.String()
}

func failedReadSession(t *testing.T, q *dbgen.Queries, accountID int64) string {
	t.Helper()
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = q.CreateSession(t.Context(), dbgen.CreateSessionParams{Token: tok, AccountID: accountID})
	require.NoError(t, err)
	return tok
}

// openRollGame is a main-event game with a roll open in its voting stage: two
// dice, one vote, two participants, and an asset with a note and a secret.
type openRollGame struct {
	tg      testGame
	roll    dbgen.DiceRoll
	asset   dbgen.Asset
	session string // the first player's
}

func seedOpenRollGame(t *testing.T, q *dbgen.Queries) openRollGame {
	t.Helper()
	ctx := context.Background()
	g := openRollGame{tg: newTestGame(t, q, 2)}
	g.session = failedReadSession(t, q, g.tg.Players[0].AccountID)
	actor, other := g.tg.Players[0], g.tg.Players[1]

	var err error
	g.roll, err = q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: g.tg.Game.ID, RowNumber: &g.tg.Game.CurrentRow, ActorID: actor.ID, Difficulty: 4, Stage: stageVoting,
	})
	require.NoError(t, err)
	for range 2 {
		_, err = q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{RollID: g.roll.ID, PlayerID: actor.ID})
		require.NoError(t, err)
	}
	require.NoError(t, q.CreateDifficultyVote(ctx, dbgen.CreateDifficultyVoteParams{
		RollID: g.roll.ID, PlayerID: other.ID, Vote: 1,
	}))
	for _, p := range g.tg.Players {
		require.NoError(
			t,
			q.CreateRollParticipant(ctx, dbgen.CreateRollParticipantParams{RollID: g.roll.ID, PlayerID: p.ID}),
		)
	}

	owned, err := q.ListAssetsByOwner(ctx, actor.ID)
	require.NoError(t, err)
	require.NotEmpty(t, owned)
	g.asset = owned[0]
	_, err = q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{AssetID: g.asset.ID, Position: 1, Text: "a note"})
	require.NoError(t, err)
	_, err = q.CreateSecret(ctx, dbgen.CreateSecretParams{AssetID: g.asset.ID, AuthorID: actor.ID, Text: "a secret"})
	require.NoError(t, err)
	return g
}

// listLen is the length of the list under key, failing the test if it is not one.
func listLen(t *testing.T, body map[string]any, key string) int {
	t.Helper()
	list, ok := body[key].([]any)
	require.Truef(t, ok, "%q is not a list in %v", key, body)
	return len(list)
}

func TestFailedReadOnARoutesList500s(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	open := seedOpenRollGame(t, q)

	// A resolved roll whose plan is still resolving: no roll is open.
	planned := newTestGame(t, q, 2, gametest.WithPlan(gametest.SeedPlan{
		PreparerIdx: 0, PlanType: model.PlanMakeDemands, Category: model.CategoryPower, Row: 1, RowOrder: 1,
	}))
	plans, err := q.ListPlansByGame(ctx, planned.Game.ID)
	require.NoError(t, err)
	require.Len(t, plans, 1)
	require.NoError(t, q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: plans[0].ID, Status: model.PlanResolving}))
	linked, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: planned.Game.ID, PlanID: &plans[0].ID, RowNumber: &planned.Game.CurrentRow,
		ActorID: planned.Players[0].ID, Difficulty: 3, Stage: stageResolved,
	})
	require.NoError(t, err)
	result, outcome := int16(5), makeOutcome
	require.NoError(
		t,
		q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{ID: linked.ID, Result: &result, Outcome: &outcome}),
	)
	plannedSession := failedReadSession(t, q, planned.Players[0].AccountID)

	// A game in the Shake-Up, its first roll open.
	shake, err := gametest.SeedShakeUp(ctx, q, []string{"s1-" + randSuffix(), "s2-" + randSuffix()})
	require.NoError(t, err)
	shakeSession := failedReadSession(t, q, shake.Players[0].AccountID)
	_, err = q.GetOpenShakeUpRollByGame(ctx, shake.Game.ID)
	require.NoError(t, err, "the seeded Shake-Up has its first roll open")

	table := func(id int64) string { return fmt.Sprintf("/api/tables/%d", id) }

	cases := []struct {
		name  string
		query string // the read that fails
		route readRoute
		// what the route answers when every read works, and that the failure
		// would have left out
		working func(t *testing.T, body map[string]any)
	}{
		{
			"active roll: the list of rolls", "ListDiceRollsByGame",
			readRoute{"GET", table(open.tg.Game.ID) + "/rolls/active", "", open.session},
			func(t *testing.T, b map[string]any) { assert.NotNil(t, b["roll"]) },
		},
		{
			"active roll: its dice", "ListDiceByRoll",
			readRoute{"GET", table(open.tg.Game.ID) + "/rolls/active", "", open.session},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 2, listLen(t, b, "dice")) },
		},
		{
			"active roll: its votes", "ListVotesByRoll",
			readRoute{"GET", table(open.tg.Game.ID) + "/rolls/active", "", open.session},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 1, listLen(t, b, "votes")) },
		},
		{
			"active roll: its participants", "ListParticipantsByRoll",
			readRoute{"GET", table(open.tg.Game.ID) + "/rolls/active", "", open.session},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 2, listLen(t, b, "participants")) },
		},
		{
			"active roll: the plans, to find a resolved roll whose plan is resolving", "ListPlansByGame",
			readRoute{"GET", table(planned.Game.ID) + "/rolls/active", "", plannedSession},
			func(t *testing.T, b map[string]any) {
				roll, ok := b["roll"].(map[string]any)
				require.True(t, ok, "the resolved roll is the active one: %v", b)
				assert.InDelta(t, linked.ID, roll["id"], 0)
			},
		},
		{
			"unseen rolls: the list", "ListRollsSeen",
			readRoute{"GET", table(planned.Game.ID) + "/seen/rolls", "", plannedSession},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 1, listLen(t, b, "unseen_roll_ids")) },
		},
		{
			"active roll in the Shake-Up: the open roll", "GetOpenShakeUpRollByGame",
			readRoute{"GET", table(shake.Game.ID) + "/rolls/active", "", shakeSession},
			func(t *testing.T, b map[string]any) { assert.NotNil(t, b["roll"]) },
		},
		{
			"active roll in the Shake-Up: its dice", "ListDiceByRoll",
			readRoute{"GET", table(shake.Game.ID) + "/rolls/active", "", shakeSession},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 2, listLen(t, b, "dice")) },
		},
		{
			"active roll in the Shake-Up: its participants", "ListParticipantsByRoll",
			readRoute{"GET", table(shake.Game.ID) + "/rolls/active", "", shakeSession},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 1, listLen(t, b, "participants")) },
		},
		{
			"a roll: its dice", "ListDiceByRoll",
			readRoute{"GET", fmt.Sprintf("/api/rolls/%d", open.roll.ID), "", open.session},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 2, listLen(t, b, "dice")) },
		},
		{
			"a roll: its votes", "ListVotesByRoll",
			readRoute{"GET", fmt.Sprintf("/api/rolls/%d", open.roll.ID), "", open.session},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 1, listLen(t, b, "votes")) },
		},
		{
			"a roll: its participants", "ListParticipantsByRoll",
			readRoute{"GET", fmt.Sprintf("/api/rolls/%d", open.roll.ID), "", open.session},
			func(t *testing.T, b map[string]any) { assert.Equal(t, 2, listLen(t, b, "participants")) },
		},
		{
			"assets: the secret counts", "CountSecretsByGame",
			readRoute{"GET", table(open.tg.Game.ID) + "/assets", "", open.session},
			func(t *testing.T, b map[string]any) {
				assert.InDelta(t, 1, assetNamed(t, b, open.asset.ID)["secret_count"], 0)
			},
		},
		{
			"assets: the marginalia", "ListMarginaliaByGame",
			readRoute{"GET", table(open.tg.Game.ID) + "/assets", "", open.session},
			func(t *testing.T, b map[string]any) { assert.Len(t, assetNamed(t, b, open.asset.ID)["marginalia"], 1) },
		},
		{
			// The step the table is on, which every main-event screen is drawn from.
			"table state: the row state", "ListActiveWarsByGame",
			readRoute{"GET", table(open.tg.Game.ID) + "/state", "", open.session},
			func(t *testing.T, b map[string]any) { assert.NotNil(t, b["row_state"]) },
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			status, body, raw := c.route.send(t, pool, pool)
			require.Equalf(t, http.StatusOK, status, "every read works: %s", raw)
			c.working(t, body)

			broken := &failingQuery{pool: pool, name: c.query}
			status, _, raw = c.route.send(t, pool, broken)
			require.Truef(t, broken.ran, "%s never ran, so this case tests nothing: %s", c.query, raw)
			assert.Equalf(t, http.StatusInternalServerError, status, "a read failed: %s", raw)
			assert.JSONEq(t, failedReadBody, raw)
		})
	}
}

// A Public Record jump asks for its window with the post (window=1), so a window that can't be read
// fails the request, in the words ?around= answers with.
func TestFailedReadOfAJumpsWindow500s(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	g := newTestGame(t, q, 2)
	_, err := q.CreateSystemPost(t.Context(), dbgen.CreateSystemPostParams{
		GameID: g.Game.ID, Body: "Row 1", RowNumber: &g.Game.CurrentRow, SystemCode: new("row.advanced"),
	})
	require.NoError(t, err)
	jump := readRoute{
		"GET",
		fmt.Sprintf("/api/tables/%d/posts/anchor?code=row.advanced&row=%d&window=1", g.Game.ID, g.Game.CurrentRow),
		"", failedReadSession(t, q, g.Players[0].AccountID),
	}
	status, body, raw := jump.send(t, pool, pool)
	require.Equalf(t, http.StatusOK, status, "every read works: %s", raw)
	require.Equal(t, 1, listLen(t, body, "posts"))

	for query, says := range map[string]string{
		"ListGamePostsBefore":       "could not load posts",
		"ListGamePostsAfterLimited": "could not load posts",
		"GamePostWindowBounds":      "could not check post window bounds",
	} {
		broken := &failingQuery{pool: pool, name: query}
		status, body, raw = jump.send(t, pool, broken)
		require.Truef(t, broken.ran, "%s never ran, so this case tests nothing: %s", query, raw)
		assert.Equalf(t, http.StatusInternalServerError, status, "%s failed: %s", query, raw)
		assert.Equal(t, says, body["error"], query)
	}
}

// The roll waiting for its player rides on GET /rolls/active and is the one read
// there that the page can do without: a failed one leaves `waiting` out, which
// the page reads as no news, and still answers the roll in play.
func TestActiveRollWithoutTheWaitingRollStillAnswers(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	tg := newTestGame(t, q, 2)
	plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID: tg.Game.ID, PreparerID: tg.Players[0].ID,
		PlanType: model.PlanMakeIntroductions, Category: model.CategoryEsteem,
	})
	require.NoError(t, err)
	require.NoError(t, q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: plan.ID, Status: model.PlanResolving}))
	roll, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: tg.Game.ID, PlanID: &plan.ID, ActorID: plan.PreparerID, Difficulty: 1, Stage: stageResolved,
	})
	require.NoError(t, err)
	result, outcome := int16(1), makeOutcome
	require.NoError(
		t,
		q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{ID: roll.ID, Result: &result, Outcome: &outcome}),
	)
	route := readRoute{
		"GET", fmt.Sprintf("/api/tables/%d/rolls/active", tg.Game.ID), "",
		failedReadSession(t, q, tg.Players[0].AccountID),
	}

	status, body, raw := route.send(t, pool, pool)
	require.Equal(t, http.StatusOK, status, raw)
	require.NotNil(t, body["waiting"], "the roll is owed: %s", raw)

	broken := &failingQuery{pool: pool, name: "GetWaitingRoll"}
	status, body, raw = route.send(t, pool, broken)
	require.True(t, broken.ran, "GetWaitingRoll never ran")
	require.Equal(t, http.StatusOK, status, raw)
	assert.NotNil(t, body["roll"], raw)
	assert.NotContains(t, body, "waiting", raw)
}

// assetNamed is the asset with this id in a list answer.
func assetNamed(t *testing.T, body map[string]any, id int64) map[string]any {
	t.Helper()
	list, ok := body["assets"].([]any)
	require.True(t, ok, "no assets in %v", body)
	for _, item := range list {
		if a, ok := item.(map[string]any); ok && int64(a["id"].(float64)) == id {
			return a
		}
	}
	require.Failf(t, "asset missing", "asset %d is not in %v", id, body)
	return nil
}

// "No such row" keeps its answer: no roll in play is a 200 with no roll.
func TestNoRollInPlayStillAnswersNoRoll(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	main := newTestGame(t, q, 2)
	shake, err := gametest.SeedShakeUp(ctx, q, []string{"n1-" + randSuffix(), "n2-" + randSuffix()},
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending)) // no roll is open
	require.NoError(t, err)

	for name, c := range map[string]struct {
		gameID    int64
		accountID int64
	}{
		"main event": {main.Game.ID, main.Players[0].AccountID},
		"Shake-Up":   {shake.Game.ID, shake.Players[0].AccountID},
	} {
		t.Run(name, func(t *testing.T) {
			route := readRoute{
				"GET",
				fmt.Sprintf("/api/tables/%d/rolls/active", c.gameID),
				"",
				failedReadSession(t, q, c.accountID),
			}
			status, body, raw := route.send(t, pool, pool)
			require.Equal(t, http.StatusOK, status, raw)
			assert.Nil(t, body["roll"])
			assert.Zero(t, listLen(t, body, "dice"))
			assert.Zero(t, listLen(t, body, "votes"))
			assert.Zero(t, listLen(t, body, "participants"))
			assert.Contains(t, body, "waiting", raw)
			assert.Nil(t, body["waiting"], raw)
		})
	}
}

// The Prologue's round is the one phase-specific read the table state can do
// without: the client keeps the round it holds, and the Prologue's own sheets
// read brings it again. So the state answers 200 without the field.
func TestTableStateWithoutThePrologueRoundStillAnswers(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	tg := newTestGame(t, q, 2)
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: model.PhasePrologue}))
	route := readRoute{
		"GET",
		fmt.Sprintf("/api/tables/%d/state", tg.Game.ID),
		"",
		failedReadSession(t, q, tg.Players[0].AccountID),
	}

	status, body, raw := route.send(t, pool, pool)
	require.Equal(t, http.StatusOK, status, raw)
	require.Contains(t, body, "prologue_round_state", "every read works")

	broken := &failingQuery{pool: pool, name: "CountPrologueChoicesByGameGrouped"}
	status, body, raw = route.send(t, pool, broken)
	require.True(t, broken.ran, "the read never ran, so this tests nothing: %s", raw)
	assert.Equal(t, http.StatusOK, status, raw)
	assert.NotContains(t, body, "prologue_round_state")
	assert.Contains(t, body, "players", "the rest of the table is still there")
}

// An asset's change is saved before it is announced. A note or a secret count
// that can't be read then doesn't fail the request, which would say the change
// hadn't happened: the answer is the asset as it now stands, without the fields
// it couldn't read (the client keeps its own).
func TestAssetRenameSurvivesAnUnreadableNoteOrCount(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	for _, query := range []string{"ListMarginaliaByAsset", "CountSecretsByAsset"} {
		t.Run(query, func(t *testing.T) {
			g := seedOpenRollGame(t, q)
			route := readRoute{"PUT", fmt.Sprintf("/api/assets/%d", g.asset.ID), `{"name":"Renamed"}`, g.session}

			broken := &failingQuery{pool: pool, name: query}
			status, body, raw := route.send(t, pool, broken)
			require.Truef(t, broken.ran, "%s never ran, so this case tests nothing: %s", query, raw)
			require.Equal(t, http.StatusOK, status, raw)
			asset, ok := body["asset"].(map[string]any)
			require.True(t, ok, raw)
			assert.Equal(t, "Renamed", asset["name"])
			assert.NotContains(t, asset, "marginalia", "not guessed as none")
			assert.NotContains(t, asset, "secret_count", "not guessed as zero")

			saved, err := q.GetAssetByID(ctx, g.asset.ID)
			require.NoError(t, err)
			assert.Equal(t, "Renamed", saved.Name)

			// And with every read working it carries both.
			route.body = `{"name":"Renamed again"}`
			status, body, raw = route.send(t, pool, pool)
			require.Equal(t, http.StatusOK, status, raw)
			asset, ok = body["asset"].(map[string]any)
			require.True(t, ok, raw)
			assert.Len(t, asset["marginalia"], 1)
			assert.InDelta(t, 1, asset["secret_count"], 0)
		})
	}
}

// A row advance that crossed row 13 has committed by the time the phase is read
// back, and the Shake-Up is the one phase it can have moved the game to, so a
// read that fails answers that.
func TestCurrentGamePhaseWhenItCannotBeRead(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)

	assert.Equal(t, model.PhaseMainEvent, currentGamePhase(t.Context(), q, tg.Game.ID))
	broken := &failingQuery{pool: pool, name: "GetGameByID"}
	assert.Equal(t, model.PhaseShakeUp, currentGamePhase(t.Context(), dbgen.New(broken), tg.Game.ID))
	assert.True(t, broken.ran)
}

// A conscripted main character is announced, and answered, from what the
// transaction made, with no read back. That has to be the asset as it now stands:
// the conscription leverages everything the player owns, the new peer included.
func TestConscriptionAnswersAndAnnouncesTheAssetAsItStands(t *testing.T) {
	h := newAssetHarness(t, 2)
	h.loseMainCharacter(false)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[1])

	code, body := h.conscriptRoute()
	require.Equalf(t, http.StatusCreated, code, "%v", body)
	answered, ok := body["asset"].(map[string]any)
	require.True(t, ok, "%v", body)
	id := int64(answered["id"].(float64))

	code, listed := h.do("GET", 0, fmt.Sprintf("/api/tables/%d/assets", h.tg.Game.ID), nil)
	require.Equal(t, http.StatusOK, code)
	read := assetNamed(t, listed, id)
	assert.Equal(t, true, read["is_leveraged"], "a fresh read: the conscription leveraged it")
	assert.Equal(t, read, answered, "the answer is the asset as a fresh read has it")

	announced := payloadsOf[struct {
		Asset map[string]any `json:"asset"`
	}](t, frames(), model.EventAssetCreated)
	require.Len(t, announced, 1)
	assert.Equal(t, read, announced[0].Asset, "asset.created carries it too")
}
