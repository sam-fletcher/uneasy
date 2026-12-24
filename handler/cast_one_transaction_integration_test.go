//go:build integration

package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// failParticipantInserts makes every insert of a roll participant in this game fail until the
// returned restore runs (or the test ends). A cast writes the roll, then its dice, then its
// participants, so this is a write that fails after the others landed: inside a transaction
// all of them go, and outside one they would stay and strand the plan.
func (h *planLifecycle) failParticipantInserts() (restore func()) {
	h.t.Helper()
	ctx := context.Background()
	name := fmt.Sprintf("test_fail_participants_%d", h.tg.Game.ID)
	_, err := h.pool.Exec(ctx, fmt.Sprintf(`
		CREATE FUNCTION %[1]s() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF EXISTS (SELECT 1 FROM dice_rolls r WHERE r.id = NEW.roll_id AND r.game_id = %[2]d) THEN
				RAISE EXCEPTION 'injected: participant insert failed';
			END IF;
			RETURN NEW;
		END $$`, name, h.tg.Game.ID))
	require.NoError(h.t, err)
	_, err = h.pool.Exec(ctx, fmt.Sprintf(
		`CREATE TRIGGER %[1]s BEFORE INSERT ON dice_roll_participants FOR EACH ROW EXECUTE FUNCTION %[1]s()`, name))
	require.NoError(h.t, err)
	restore = func() {
		_, _ = h.pool.Exec(ctx, fmt.Sprintf(`DROP TRIGGER IF EXISTS %[1]s ON dice_roll_participants`, name))
		_, _ = h.pool.Exec(ctx, fmt.Sprintf(`DROP FUNCTION IF EXISTS %s()`, name))
	}
	h.t.Cleanup(restore)
	return restore
}

// planPosts is how many scene posts of planID say marker.
func (h *planLifecycle) planPosts(planID int64, marker string) int {
	h.t.Helper()
	return h.count(`SELECT count(*) FROM scene_posts WHERE plan_id = $1 AND body LIKE '%' || $2 || '%'`,
		planID, marker)
}

// planStateText is the plan's saved state, to show a failed request changed none of it.
func (h *planLifecycle) planStateText(planID int64) string {
	h.t.Helper()
	var s string
	require.NoError(h.t, h.pool.QueryRow(context.Background(),
		`SELECT resolution_data::text FROM plans WHERE id = $1`, planID).Scan(&s))
	return s
}

// castCase is a plan parked at the step that casts its dice.
type castCase struct {
	name   string
	okCode int
	// setup returns the plan, the caster's index, the route, its body, and a phrase the
	// cast's own post or log line carries (and nothing else on the plan does).
	setup func(t *testing.T, h *planLifecycle) (planID int64, idx int, path string, body any, marker string)
}

func castCases() []castCase {
	return []castCase{
		{
			"spread_propaganda sp-cast-roll",
			http.StatusOK,
			func(t *testing.T, h *planLifecycle) (int64, int, string, any, string) {
				plan, prepIdx := spPrepared(t, h)
				require.Nil(t, h.resolve(plan.ID))
				return plan.ID, prepIdx, spPath(plan.ID, "sp-cast-roll"),
					map[string]any{"narration": "A creed for the whole realm."}, "A creed for the whole realm."
			},
		},
		{
			"spread_rumors sr-cast-roll",
			http.StatusOK,
			func(t *testing.T, h *planLifecycle) (int64, int, string, any, string) {
				prepIdx := h.focusPlayerIdx()
				subject := h.seedPeer((prepIdx+1)%len(h.tg.Players), "the Duchess")
				notes := "what they say"
				plan := h.prepare(PreparePlanRequest{
					PlanType: model.PlanSpreadRumors, TargetAssetID: &subject, PreparationNotes: &notes,
				})
				h.jumpToRow(*plan.RowNumber)
				require.Nil(t, h.resolve(plan.ID))
				return plan.ID, prepIdx, srPath(plan.ID, "sr-cast-roll"),
					map[string]any{
						"rumor": "The Duchess never was.",
						"how":   "Over every table.",
					}, "The Duchess never was."
			},
		},
		{
			"chronicle_histories cast-roll",
			http.StatusOK,
			func(t *testing.T, h *planLifecycle) (int64, int, string, any, string) {
				notes := "the lost charter"
				plan := h.prepare(PreparePlanRequest{PlanType: model.PlanChronicleHistories, PreparationNotes: &notes})
				h.jumpToRow(*plan.RowNumber)
				require.Nil(t, h.resolve(plan.ID))
				return plan.ID, h.preparerIdxFor(plan.ID), planPath(plan.ID, "cast-roll"),
					map[string]any{"scene": "The archive opens at dusk."}, "The archive opens at dusk."
			},
		},
		{
			"make_introductions finalize-peers",
			http.StatusCreated,
			func(t *testing.T, h *planLifecycle) (int64, int, string, any, string) {
				prepIdx := h.focusPlayerIdx()
				notes := "introductions"
				plan := h.prepare(
					PreparePlanRequest{PlanType: model.PlanMakeIntroductions, PeerCount: 1, PreparationNotes: &notes},
				)
				h.jumpToRow(*plan.RowNumber)
				require.Nil(t, h.resolve(plan.ID))
				return plan.ID, prepIdx, planPath(plan.ID, "finalize-peers"), miNames("Lord Pell"), "sent word ahead"
			},
		},
		{
			"propose_decree call-roll",
			http.StatusOK,
			func(t *testing.T, h *planLifecycle) (int64, int, string, any, string) {
				focus := h.focusPlayerIdx()
				plan := pdPrepareAndResolve(t, h, focus)
				pdDeclineRemaining(t, h, plan.ID)
				return plan.ID, focus, planPath(plan.ID, "call-roll"), nil, "declared the debate over"
			},
		},
		{
			"exchange_courtiers fair-trade decline",
			http.StatusOK,
			func(t *testing.T, h *planLifecycle) (int64, int, string, any, string) {
				asset := h.seedPeer(0, "Silver Courtier")
				targetPeer := h.seedPeer(1, "P2 target peer")
				notes := "poach"
				plan := h.prepare(PreparePlanRequest{
					PlanType: model.PlanExchangeCourtiers, TargetPlayerID: &h.tg.Players[1].ID,
					TargetAssetID: &targetPeer, PreparationNotes: &notes,
				})
				h.jumpToRow(*plan.RowNumber)
				require.Nil(t, h.resolveAndCast(plan.ID))
				code, body := h.post(1, planPath(plan.ID, "fair-trade"),
					map[string]any{"action": "offer", "offered_asset_id": asset})
				require.Equalf(t, http.StatusOK, code, "offer: %v", body)
				return plan.ID, 0, planPath(plan.ID, "fair-trade"), map[string]any{"action": "decline"},
					"declined the fair trade"
			},
		},
	}
}

// A cast writes the plan's state, its narration or log line, and the roll with its dice and
// participants. If the last of those fails, none of it may stay: no roll without participants
// (nothing would ever resolve it), no closed step without a roll, no line on the table that
// the retry posts a second time. The retry then casts, and says it once.
func TestCast_AFailedInsertLeavesNothingAndTheRetryCasts(t *testing.T) {
	for _, c := range castCases() {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, idx, path, body, marker := c.setup(t, h)
			before := h.planStateText(planID)
			posts := h.count(`SELECT count(*) FROM scene_posts WHERE plan_id = $1`, planID)
			restore := h.failParticipantInserts()

			code, resp := h.post(idx, path, body)

			require.Equalf(t, http.StatusInternalServerError, code, "the insert failed: %v", resp)
			assert.Zero(t, h.rollCount(planID), "no roll was left behind")
			assert.Equal(t, before, h.planStateText(planID), "the plan's state is as it was")
			assert.Equal(t, posts, h.count(`SELECT count(*) FROM scene_posts WHERE plan_id = $1`, planID),
				"nothing was posted")

			restore()
			code, resp = h.post(idx, path, body)
			require.Equalf(t, c.okCode, code, "the retry casts: %v", resp)
			assert.Equal(t, 1, h.rollCount(planID))
			assert.Equal(t, len(h.tg.Players), h.count(
				`SELECT count(*) FROM dice_roll_participants rp JOIN dice_rolls r ON r.id = rp.roll_id WHERE r.plan_id = $1`,
				planID,
			), "every player is on the roll")
			assert.Equal(t, 1, h.planPosts(planID, marker), "said once")
		})
	}
}

// The last difficulty vote saves the ballot, the adjusted difficulty, the stage and the result
// line in one transaction. A read or a write that fails in it, the line's included, leaves the
// roll at its vote with every earlier vote in and the last one still to cast.
func TestCast_AFailureInTheLastVoteLeavesTheBallotOpen(t *testing.T) {
	for _, query := range []string{
		"ListParticipantsByRoll", "GetPlansTargeting", "ListAssetsByOwner", "SetDiceRollStage", "CreateSystemPost",
	} {
		t.Run(query, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			_, prepIdx, roll := spResolving(t, h)
			require.NotNil(t, roll)
			code, resp := h.post(prepIdx, rollPath(roll.ID, "call-vote"), nil)
			require.Equalf(t, http.StatusOK, code, "call-vote: %v", resp)
			vote := rollPath(roll.ID, "vote")
			for i := range 2 {
				code, resp = h.post(i, vote, map[string]any{"vote": 1})
				require.Equalf(t, http.StatusOK, code, "vote %d: %v", i, resp)
			}
			posts := h.count(`SELECT count(*) FROM scene_posts WHERE game_id = $1`, h.tg.Game.ID)

			s := newStopAt(h, query, true, false)
			s.poison = true // as a real database error: a dropped one would still fail the commit
			s.armed.Store(true)
			code, resp = postVia(t, h, stoppedRouter(h, s), 2, vote, map[string]any{"vote": 1})
			require.Positivef(t, s.hits.Load(), "%s never failed, so this tests nothing: %v", query, resp)
			require.Equalf(t, http.StatusInternalServerError, code, "%s failed: %v", query, resp)

			got, err := h.q.GetDiceRollByID(t.Context(), roll.ID)
			require.NoError(t, err)
			assert.Equal(t, stageVoting, got.Stage, "the roll is still at its vote")
			assert.Nil(t, got.AdjustedDifficulty, "the ballot is not revealed")
			assert.Equal(t, 2, h.count(`SELECT count(*) FROM difficulty_votes WHERE roll_id = $1`, roll.ID),
				"the last vote is not recorded")
			assert.Equal(t, posts, h.count(`SELECT count(*) FROM scene_posts WHERE game_id = $1`, h.tg.Game.ID),
				"nothing was posted")

			code, resp = h.post(2, vote, map[string]any{"vote": 1})
			require.Equalf(t, http.StatusOK, code, "the retry votes: %v", resp)
			got, err = h.q.GetDiceRollByID(t.Context(), roll.ID)
			require.NoError(t, err)
			assert.Equal(t, stageLeverage, got.Stage)
			require.NotNil(t, got.AdjustedDifficulty)
		})
	}
}

// Skipping the vote reads who can commit and who still owes a decision before it saves the
// leverage stage: a failed read of either leaves the roll at its vote.
func TestCast_AFailedReadWhileSkippingTheVoteLeavesItOpen(t *testing.T) {
	for _, query := range []string{"GetPlansTargeting", "ListAssetsByOwner"} {
		t.Run(query, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			_, prepIdx, roll := spResolving(t, h)
			path := rollPath(roll.ID, "skip-vote")

			h.postFailingAnyBody(prepIdx, query, 0, path, nil)

			got, err := h.q.GetDiceRollByID(t.Context(), roll.ID)
			require.NoError(t, err)
			assert.Equal(t, stageDecideVote, got.Stage, "the stage did not move")
			code, resp := h.post(prepIdx, path, nil)
			require.Equalf(t, http.StatusOK, code, "the retry skips the vote: %v", resp)
		})
	}
}

// A guest's roll at a festivity is made, seeded and recorded in the festivity's one
// transaction. A failed insert leaves no roll and no recorded id, so the guest can roll again.
func TestCast_AFailedGuestRollLeavesNothingAndTheGuestCanRollAgain(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guestIdx := (hostIdx + 1) % len(h.tg.Players)
	path := hfPath(plan.ID, "guest-roll")
	body := map[string]any{"action": "roll"}
	before := h.planStateText(plan.ID)
	restore := h.failParticipantInserts()

	code, resp := h.post(guestIdx, path, body)

	require.Equalf(t, http.StatusInternalServerError, code, "the insert failed: %v", resp)
	assert.Zero(t, h.rollCount(plan.ID), "no roll was left behind")
	assert.Equal(t, before, h.planStateText(plan.ID), "no roll id was recorded")

	restore()
	code, resp = h.post(guestIdx, path, body)
	require.Equalf(t, http.StatusCreated, code, "the guest rolls again: %v", resp)
	assert.Equal(t, 1, h.rollCount(plan.ID))
}

// What the advance to leverage reads (who can commit, who still owes a decision) is read inside
// the festivity's transaction, with the roll's creation. Broken outside it, the read is never
// reached; it used to run after the commit, and a failure there answered 500 with the roll made
// and recorded, so the retry was refused.
func TestCast_AGuestRollReadsWhoMustDecideInsideItsTransaction(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guestIdx := (hostIdx + 1) % len(h.tg.Players)
	broken := &failingQuery{pool: h.pool, name: "ListAssetsByOwner"}
	router := mountedRouter(&db.Store{Pool: h.pool, Q: dbgen.New(broken)}, h.manager)
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, hfPath(plan.ID, "guest-roll"),
		strings.NewReader(`{"action":"roll"}`))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[guestIdx]})
	rec := httptest.NewRecorder()

	serveGuarded(t, router, rec, req)

	require.Equalf(t, http.StatusCreated, rec.Code, "no read outside the transaction decides it: %s", rec.Body)
	assert.False(t, broken.ran, "the read was made inside the transaction, where it cannot be broken from here")
	assert.Equal(t, 1, h.rollCount(plan.ID))
}
