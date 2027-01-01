//go:build integration

package handler

// The war views read a game's war tables as one batch (dbgen.WarReads): these hold each of its
// answers to the generated query it stands in for, and show that a read failing inside it is a
// failed request, never a list with something missing.

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// seedWarTables gives a game one war of each kind the reads filter between: active, with a
// surrendered participant, costs on two rows and an open proposal behind a settled one; ended,
// with an open claim and a taken one; and ended with nothing left. It returns the three.
func seedWarTables(t *testing.T, q *dbgen.Queries, tg testGame) []int64 {
	t.Helper()
	ctx := context.Background()
	game, p := tg.Game, tg.Players
	row := game.CurrentRow
	war := func() dbgen.War {
		origin := createPlanOnRow(t, q, &game, &p[0], model.PlanMakeWar, model.CategoryPower, row)
		w, err := q.CreateWar(ctx, dbgen.CreateWarParams{GameID: game.ID, OriginPlanID: origin.ID, StartedAtRow: row})
		require.NoError(t, err)
		for i, side := range []int16{1, 2, 2} {
			require.NoError(t, q.AddWarParticipant(ctx, dbgen.AddWarParticipantParams{
				WarID: w.ID, PlayerID: p[i].ID, Side: side, JoinedAtRow: row,
			}))
		}
		return w
	}
	active, claimed, done := war(), war(), war()

	require.NoError(t, q.SetWarParticipantSurrendered(ctx, dbgen.SetWarParticipantSurrenderedParams{
		WarID: active.ID, PlayerID: p[2].ID, SurrenderedAtRow: &row,
	}))
	for _, c := range []struct {
		row           int16
		payer, target int64
	}{{row, p[1].ID, p[0].ID}, {row, p[0].ID, p[1].ID}, {row + 1, p[0].ID, p[1].ID}} {
		_, err := q.CreateBattleCost(ctx, dbgen.CreateBattleCostParams{
			WarID: active.ID, RowNumber: c.row, PayerID: c.payer, OpponentID: c.target, Choice: "break_asset",
		})
		require.NoError(t, err)
	}
	settled, err := q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
		WarID: active.ID, ProposerID: p[0].ID, Terms: "Refused.",
	})
	require.NoError(t, err)
	require.NoError(t, q.ClosePeaceProposal(ctx, dbgen.ClosePeaceProposalParams{ID: settled.ID, RowNumber: row}))
	open, err := q.CreatePeaceProposal(ctx, dbgen.CreatePeaceProposalParams{
		WarID: active.ID, ProposerID: p[1].ID, Terms: "A truce.",
	})
	require.NoError(t, err)
	for _, id := range []int64{settled.ID, open.ID} {
		for _, voter := range []int64{p[1].ID, p[0].ID} {
			require.NoError(t, q.UpsertPeaceVote(ctx, dbgen.UpsertPeaceVoteParams{
				ProposalID: id, PlayerID: voter, Accepted: true,
			}))
		}
		require.NoError(t, q.CreatePeaceAnswer(ctx, dbgen.CreatePeaceAnswerParams{
			ProposalID: id, PlayerID: p[0].ID, Kind: "changes", Prices: []byte(`[]`),
		}))
	}

	for _, w := range []dbgen.War{claimed, done} {
		require.NoError(t, q.EndWar(ctx, dbgen.EndWarParams{ID: w.ID, EndedAtRow: &row}))
	}
	for _, claimant := range []int64{p[1].ID, p[2].ID} {
		require.NoError(t, q.CreateSurrenderClaim(ctx, dbgen.CreateSurrenderClaimParams{
			WarID: claimed.ID, SurrenderedID: p[0].ID, ClaimantID: claimant,
		}))
	}
	claims, err := q.ListOpenSurrenderClaimsByWar(ctx, claimed.ID)
	require.NoError(t, err)
	mc, err := q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{GameID: game.ID, OwnerID: p[0].ID})
	require.NoError(t, err)
	require.NoError(t, q.FulfillSurrenderClaim(ctx, dbgen.FulfillSurrenderClaimParams{
		ID: claims[0].ID, AssetID: &mc.ID,
	}))
	_, err = q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: game.ID, RowNumber: &row, ActorID: p[0].ID, Difficulty: 3, Stage: stageVoting,
	})
	require.NoError(t, err)
	return []int64{active.ID, claimed.ID, done.ID}
}

// assertWarReadsMatch compares every answer of one batch with the generated queries'.
func assertWarReadsMatch(t *testing.T, q *dbgen.Queries, got *dbgen.WarReads, tg testGame, wars []int64) {
	t.Helper()
	ctx := context.Background()
	gameID := tg.Game.ID
	same := func(what string, want any, wantErr error, have any, haveErr error) {
		t.Helper()
		assert.Equal(t, want, have, what)
		assert.ErrorIs(t, haveErr, wantErr, what)
	}

	game, err := q.GetGameByID(ctx, gameID)
	require.NoError(t, err)
	assert.Equal(t, game, got.Game)
	roll, err := q.GetOpenRollByGame(ctx, gameID)
	if isNoRows(err) {
		assert.Nil(t, got.OpenRoll)
	} else {
		require.NoError(t, err)
		assert.Equal(t, &roll, got.OpenRoll)
	}
	claims, err := q.ListOpenSurrenderClaimsByGame(ctx, gameID)
	same("claims", claims, err, got.Claims, nil)
	listed, err := q.ListActiveOrClaimedWarsByGame(ctx, gameID)
	same("listed wars", listed, err, got.Listed, nil)
	active, err := q.ListActiveWarsByGame(ctx, gameID)
	same("active wars", active, err, got.Active, nil)
	haveActive, haveErr := got.ListActiveWarsByGame(ctx, gameID)
	same("active wars by method", active, nil, haveActive, haveErr)
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	same("rankings", rankings, err, got.Rankings, nil)
	haveRankings, haveErr := got.ListRankingsByGame(ctx, gameID)
	same("rankings by method", rankings, nil, haveRankings, haveErr)
	refused, err := q.ListRefusedPeaceProposersByGame(ctx, gameID)
	haveRefused, haveErr := got.ListRefusedPeaceProposersByGame(ctx, gameID)
	same("refused proposers", refused, err, haveRefused, haveErr)
	players, err := q.GetPlayersByGame(ctx, gameID)
	same("players", players, err, got.Players, nil)
	assets, err := q.ListAssetsByGame(ctx, gameID)
	same("assets", assets, err, got.Assets, nil)

	plans, err := q.ListPlansByGame(ctx, gameID)
	require.NoError(t, err)
	for _, plan := range plans {
		have, hErr := got.GetPlanByID(ctx, plan.ID)
		want, wErr := q.GetPlanByID(ctx, plan.ID)
		same("plan", want, wErr, have, hErr)
	}
	_, err = got.GetPlanByID(ctx, 0)
	require.ErrorIs(t, err, pgx.ErrNoRows)

	for _, id := range append(wars, 0) { // and a war there is none of
		parts, err := q.ListWarParticipants(ctx, id)
		have, hErr := got.ListWarParticipants(ctx, id)
		same("participants", parts, err, have, hErr)
		standing, err := q.ListActiveWarParticipants(ctx, id)
		have, hErr = got.ListActiveWarParticipants(ctx, id)
		same("standing participants", standing, err, have, hErr)
		for _, row := range []int16{tg.Game.CurrentRow, tg.Game.CurrentRow + 1} {
			arg := dbgen.ListBattleCostsForRowParams{WarID: id, RowNumber: row}
			want, wErr := q.ListBattleCostsForRow(ctx, arg)
			costs, cErr := got.ListBattleCostsForRow(ctx, arg)
			same("costs", want, wErr, costs, cErr)
			for _, payer := range tg.Players {
				one := dbgen.ListBattleCostsByPayerForRowParams{WarID: id, RowNumber: row, PayerID: payer.ID}
				want, wErr = q.ListBattleCostsByPayerForRow(ctx, one)
				costs, cErr = got.ListBattleCostsByPayerForRow(ctx, one)
				same("a payer's costs", want, wErr, costs, cErr)
			}
		}
		prop, err := q.GetOpenPeaceProposal(ctx, id)
		haveProp, hErr := got.GetOpenPeaceProposal(ctx, id)
		same("open proposal", prop, err, haveProp, hErr)
		if err == nil {
			votes, vErr := q.ListPeaceVotes(ctx, prop.ID)
			haveVotes, hvErr := got.ListPeaceVotes(ctx, prop.ID)
			same("votes", votes, vErr, haveVotes, hvErr)
			answers, aErr := q.ListPeaceAnswers(ctx, prop.ID)
			haveAnswers, haErr := got.ListPeaceAnswers(ctx, prop.ID)
			same("answers", answers, aErr, haveAnswers, haErr)
		}
		open, err := q.ListOpenSurrenderClaimsByWar(ctx, id)
		haveOpen, hErr := got.ListOpenSurrenderClaimsByWar(ctx, id)
		same("a war's claims", open, err, haveOpen, hErr)
	}
}

// assertByGameQueries holds each game-wide query the batch adds to what wars.sql says of it: the
// per-war query for every war of the game, in the same order within a war. wars is in id order.
func assertByGameQueries(t *testing.T, q *dbgen.Queries, gameID int64, wars []int64) {
	t.Helper()
	ctx := context.Background()
	parts, costs := []dbgen.WarParticipant{}, []dbgen.WarBattleCost{}
	proposals, votes := []dbgen.WarPeaceProposal{}, []dbgen.WarPeaceVote{}
	for _, id := range wars {
		p, err := q.ListWarParticipants(ctx, id)
		require.NoError(t, err)
		parts = append(parts, p...)
		for row := int16(1); row <= publicRecordRowCount; row++ {
			c, err := q.ListBattleCostsForRow(ctx, dbgen.ListBattleCostsForRowParams{WarID: id, RowNumber: row})
			require.NoError(t, err)
			costs = append(costs, c...)
		}
		prop, err := q.GetOpenPeaceProposal(ctx, id)
		if !isNoRows(err) {
			require.NoError(t, err)
			proposals = append([]dbgen.WarPeaceProposal{prop}, proposals...) // newest first
		}
	}
	all, err := q.ListPeaceVotesByGame(ctx, gameID)
	require.NoError(t, err)
	for _, v := range all {
		if len(votes) > 0 && votes[len(votes)-1].ProposalID == v.ProposalID {
			continue
		}
		of, err := q.ListPeaceVotes(ctx, v.ProposalID)
		require.NoError(t, err)
		votes = append(votes, of...)
	}
	assert.Equal(t, votes, all, "votes")

	allAnswers, err := q.ListPeaceAnswersByGame(ctx, gameID)
	require.NoError(t, err)
	var answers []dbgen.WarPeaceAnswer
	for _, prop := range proposals {
		of, err := q.ListPeaceAnswers(ctx, prop.ID)
		require.NoError(t, err)
		answers = append(answers, of...)
	}
	assert.ElementsMatch(t, answers, allAnswers, "answers")

	gotParts, err := q.ListWarParticipantsByGame(ctx, gameID)
	require.NoError(t, err)
	assert.Equal(t, parts, gotParts, "participants")
	gotCosts, err := q.ListBattleCostsByGame(ctx, gameID)
	require.NoError(t, err)
	assert.Equal(t, costs, gotCosts, "costs")
	gotProposals, err := q.ListOpenPeaceProposalsByGame(ctx, gameID)
	require.NoError(t, err)
	assert.Equal(t, proposals, gotProposals, "open proposals")
}

func TestWarReadsMatchTheGeneratedQueries(t *testing.T) {
	q := dbgen.New(openTestDB(t))
	ctx := context.Background()

	full := newTestGame(t, q, 3)
	other := newTestGame(t, q, 3)
	wars := seedWarTables(t, q, full)
	seedWarTables(t, q, other) // another table's wars stay out of this one's reads
	empty := newTestGame(t, q, 3)

	for name, c := range map[string]struct {
		tg   testGame
		wars []int64
	}{"full": {full, wars}, "empty": {empty, nil}} {
		got, err := q.WarReads(ctx, c.tg.Game.ID)
		require.NoError(t, err, name)
		assertWarReadsMatch(t, q, got, c.tg, c.wars)
		assertByGameQueries(t, q, c.tg.Game.ID, c.wars)
	}
	got, err := q.WarReads(ctx, full.Game.ID)
	require.NoError(t, err)
	assert.Len(t, got.Listed, 2, "the active war and the one with a claim open")
	assert.Len(t, got.Active, 1)
	assert.Len(t, got.Claims, 1)
	barred, err := got.ListRefusedPeaceProposersByGame(ctx, full.Game.ID)
	require.NoError(t, err)
	assert.Len(t, barred, 1, "the refused offer bars its proposer this row")
	assert.NotNil(t, got.OpenRoll)
	assert.NotEmpty(t, got.Rankings)

	// The reads are one game's: asked for another's, they refuse rather than answer with these.
	wars2, err := got.ListActiveWarsByGame(ctx, other.Game.ID)
	require.Error(t, err)
	assert.Empty(t, wars2)
	rankings, err := got.ListRankingsByGame(ctx, other.Game.ID)
	require.Error(t, err)
	assert.Empty(t, rankings)

	_, err = q.WarReads(ctx, 0)
	require.ErrorIs(t, err, pgx.ErrNoRows)
}

// failsInBatch breaks the batch's statement named query when the database runs it, not before,
// and sends it last: everything else is read, so only that answer is missing. Sent in place, the
// statements behind it would be skipped too, and a war with no plan read is a 500 by itself.
// query has no LIMIT of its own.
type failsInBatch struct {
	*pgxpool.Pool

	query string
	ran   bool
}

func (f *failsInBatch) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	i := slices.IndexFunc(b.QueuedQueries, func(qq *pgx.QueuedQuery) bool {
		return strings.Contains(qq.SQL, "-- name: "+f.query+" ")
	})
	if i >= 0 {
		qq := b.QueuedQueries[i]
		qq.SQL += "\nLIMIT (SELECT -1)" // refused as it runs: LIMIT must not be negative
		b.QueuedQueries = append(slices.Delete(b.QueuedQueries, i, i+1), qq)
		f.ran = true
	}
	return f.Pool.SendBatch(ctx, b)
}

// getVia is a GET of one of h's paths through a server over q.
func getVia(h *planLifecycle, q dbgen.DBTX, path string) *httptest.ResponseRecorder {
	router := mountedRouter(&db.Store{Pool: h.pool, Q: dbgen.New(q)}, h.manager)
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[0]})
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

// Either war view answers 500 when a statement of the batch fails, never a list with the ranks or
// a war's rows missing, and nothing of the error's text.
func TestWarViews_AFailedReadIsA500(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, _, _, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)

	for _, query := range []string{"ListRankingsByGame", "ListWarParticipantsByGame", "ListBattleCostsByGame"} {
		for _, path := range []string{
			"/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/wars",
			"/api/plans/" + strconv.FormatInt(planID, 10) + "/war-state",
		} {
			broken := &failsInBatch{Pool: h.pool, query: query}
			rec := getVia(h, broken, path)

			require.Truef(t, broken.ran, "%s %s: the read never failed: %s", query, path, rec.Body)
			assert.Equalf(t, http.StatusInternalServerError, rec.Code, "%s %s: %s", query, path, rec.Body)
			assert.NotContains(t, rec.Body.String(), "LIMIT", path)
		}
	}
}

// surrenderBetween lands a write between the batch's read of the war list and its read of the
// claims: whichever is queued first is sent with everything before it, then write, then the rest.
type surrenderBetween struct {
	*pgxpool.Pool

	write func()
	ran   bool
}

func (s *surrenderBetween) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	first := slices.IndexFunc(b.QueuedQueries, func(qq *pgx.QueuedQuery) bool {
		return strings.Contains(qq.SQL, "-- name: ListActiveOrClaimedWarsByGame ") ||
			strings.Contains(qq.SQL, "-- name: ListOpenSurrenderClaimsByGame ")
	})
	if first < 0 {
		return s.Pool.SendBatch(ctx, b)
	}
	head := &pgx.Batch{QueuedQueries: b.QueuedQueries[:first+1]}
	if err := s.Pool.SendBatch(ctx, head).Close(); err != nil {
		return pgx.FailedBatchResults(b, err)
	}
	s.write()
	s.ran = true
	return s.Pool.SendBatch(ctx, &pgx.Batch{QueuedQueries: b.QueuedQueries[first+1:]})
}

// A surrender that ends a war between two of the batch's statements leaves the war on the list:
// read the claims first and the list would find it ended with no claim in hand, and drop it.
func TestWarViews_ASurrenderDuringTheReadKeepsTheWar(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	h.jumpToRow(warRow + 1)
	war, err := h.q.GetWarByOriginPlan(ctx, planID)
	require.NoError(t, err)

	racing := &surrenderBetween{Pool: h.pool, write: func() {
		row := warRow + 1
		require.NoError(t, h.q.EndWar(ctx, dbgen.EndWarParams{ID: war.ID, EndedAtRow: &row}))
		require.NoError(t, h.q.CreateSurrenderClaim(ctx, dbgen.CreateSurrenderClaimParams{
			WarID: war.ID, SurrenderedID: h.tg.Players[prepIdx].ID, ClaimantID: h.tg.Players[enemyIdx].ID,
		}))
	}}
	rec := getVia(h, racing, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/wars")

	require.True(t, racing.ran, "nothing landed between the two reads")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var body struct {
		Wars []WarStateResponse `json:"wars"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Len(t, body.Wars, 1, "the war dropped off the list")
	assert.NotEmpty(t, body.Wars[0].OpenClaims)
}

// What holds the row above the cost of battle shuts the join window, so the view offers no join
// the server would refuse: an open roll, or a surrender claim waiting while a war still owes.
func TestWarViews_AHeldRowClosesTheJoinWindow(t *testing.T) {
	for name, hold := range map[string]func(t *testing.T, h *planLifecycle, war dbgen.War, player int64){
		"an open roll": func(t *testing.T, h *planLifecycle, _ dbgen.War, player int64) {
			row := h.currentRow()
			_, err := h.q.CreateDiceRoll(context.Background(), dbgen.CreateDiceRollParams{
				GameID: h.tg.Game.ID, RowNumber: &row, ActorID: player, Difficulty: 3, Stage: stageVoting,
			})
			require.NoError(t, err)
		},
		"a surrender claim": func(t *testing.T, h *planLifecycle, war dbgen.War, player int64) {
			require.NoError(t, h.q.CreateSurrenderClaim(context.Background(), dbgen.CreateSurrenderClaimParams{
				WarID: war.ID, SurrenderedID: player, ClaimantID: h.tg.Players[0].ID,
			}))
		},
	} {
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 5)
			ctx := context.Background()
			planID, prepIdx, _, warRow := seedActiveWar(t, h)
			h.jumpToRow(warRow + 1)
			war, err := h.q.GetWarByOriginPlan(ctx, planID)
			require.NoError(t, err)
			before, err := warState(ctx, h.q, war)
			require.NoError(t, err)
			require.True(t, before.JoinOpen)

			hold(t, h, war, h.tg.Players[prepIdx].ID)

			during, err := warState(ctx, h.q, war)
			require.NoError(t, err)
			assert.False(t, during.JoinOpen)
			assert.NotEmpty(t, during.OutstandingCosts)
		})
	}
}
