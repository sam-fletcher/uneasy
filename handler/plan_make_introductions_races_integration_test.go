//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// On a Make Introductions mar each introduced peer's outcome names its own author, so
// several players can be writing a marginalia at once. The route read the plan's
// resolution_data before its transaction and saved the whole blob inside it, so two
// authors at once both saved from the same copy: both peers were created, but one
// author's Done flag and arrival entry were lost. These tests fire the writes at once,
// a fresh game per round.

func marginaliaCall(h *planLifecycle, idx int, planID int64, draftID, text string) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-marginalia",
			map[string]any{"draft_id": draftID, "text": text})
	}
}

func countAssetsNamed(t *testing.T, h *planLifecycle, name string) int {
	t.Helper()
	assets, err := h.q.ListAssetsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for i := range assets {
		if assets[i].Name == name {
			n++
		}
	}
	return n
}

// Two authors write their newcomers' marginalia in the same instant. Both outcomes must
// read Done with an arrival each, each peer must exist once, and the plan must finish
// once. Before the fix one author's Done and arrival were erased by the other's save.
func TestMakeIntroductions_Mar_TwoAuthorsAtOnce_BothArrivalsRecorded(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 2)
		require.Len(t, drafts, 2)
		authorA := (preparerIdx + 1) % len(h.tg.Players)
		authorB := (preparerIdx + 2) % len(h.tg.Players)

		marPath := "/api/plans/" + strconv.FormatInt(planID, 10) + "/introductions-mar"
		code, body := h.post(preparerIdx, marPath, map[string]any{
			"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[authorA].ID})
		require.Equalf(t, http.StatusOK, code, "round %d, other_retinue: %v", round, body)
		code, body = h.post(preparerIdx, marPath, map[string]any{
			"draft_id": drafts[1].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[authorB].ID})
		require.Equalf(t, http.StatusOK, code, "round %d, broken_arrival: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally"),
			marginaliaCall(h, authorB, planID, drafts[1].ID, "a cruel rumour"),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, first author: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, second author: %v", round, res[1].body)

		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		require.NotNil(t, mi)
		assert.Lenf(t, mi.Arrivals, 2, "round %d: both arrivals recorded", round)
		for _, d := range drafts {
			out := mi.MarOutcomeFor(d.ID)
			require.NotNilf(t, out, "round %d", round)
			assert.Truef(t, out.Done, "round %d: %s reads as written", round, d.Name)
			assert.Equalf(t, 1, countAssetsNamed(t, h, d.Name), "round %d: %s materialised once", round, d.Name)
		}
		h.requireResolved(planID, "mar")

		joined := 0
		for _, b := range allLogBodies(t, h) {
			if strings.Contains(b, "joined") && strings.Contains(b, "retinue") {
				joined++
			}
		}
		assert.Equalf(t, 2, joined, "round %d: each arrival is announced once", round)
	}
}

// One author double-submits one newcomer at once. One write lands; the other is refused
// and must leave no second peer behind (before the fix both passed the Done check on one
// read, so the peer was created twice).
func TestMakeIntroductions_Mar_SameAuthorTwiceAtOnce_OnePeer(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 1)
		author := (preparerIdx + 1) % len(h.tg.Players)
		marPath := "/api/plans/" + strconv.FormatInt(planID, 10) + "/introductions-mar"
		code, body := h.post(preparerIdx, marPath, map[string]any{
			"draft_id": drafts[0].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[author].ID})
		require.Equalf(t, http.StatusOK, code, "round %d: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, author, planID, drafts[0].ID, "first telling"),
			marginaliaCall(h, author, planID, drafts[0].ID, "second telling"),
		)
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one write lands, the other is refused (%v, %v)", round, res[0].body, res[1].body)
		assert.Equalf(t, 1, countAssetsNamed(t, h, drafts[0].Name), "round %d: one peer", round)
		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		assert.Lenf(t, mi.Arrivals, 1, "round %d: one arrival", round)
	}
}

func marOutcomeCall(h *planLifecycle, idx int, planID int64, body map[string]any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-mar", body)
	}
}

// The preparer settles the last fate while the first peer's author tries to write
// (introductions-mar and introductions-marginalia both lock the plan). The writing waits
// for every fate (owner, 2026-12-02), and that is decided on the locked row, so whichever
// request gets the lock first, the two can never both pass on an unsettled fate: the fate
// always lands; the write either lands after it or is refused whole, leaving no peer and
// no Done flag, and then goes through on a retry. Either way every save survives.
//
// (Before the rule this was the stale-save race: the fate's save dropped the author's Done
// flag and arrival, and the retry created the peer twice. The single locked read-modify-write
// is still what keeps that from coming back: a refused write saves nothing, and a landed one
// is read by the fate's own locked read.)
func TestMakeIntroductions_Mar_LastFateWhileAnAuthorWrites_NeverBothOnAnUnsettledFate(t *testing.T) {
	refused := 0
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 2)
		require.Len(t, drafts, 2)
		authorA := (preparerIdx + 1) % len(h.tg.Players)
		authorB := (preparerIdx + 2) % len(h.tg.Players)

		code, body := h.post(
			preparerIdx,
			"/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-mar",
			map[string]any{
				"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[authorA].ID},
		)
		require.Equalf(t, http.StatusOK, code, "round %d, first outcome: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally"),
			marOutcomeCall(h, preparerIdx, planID, map[string]any{
				"draft_id": drafts[1].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[authorB].ID}),
		)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, the last fate always lands: %v", round, res[1].body)
		require.Containsf(t, []int{http.StatusOK, http.StatusConflict}, res[0].code,
			"round %d, the write lands after the fate or is refused: %v", round, res[0].body)

		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		require.NotNil(t, mi)
		require.Lenf(t, mi.MarOutcomes, 2, "round %d: both fates recorded", round)
		if res[0].code == http.StatusConflict {
			refused++
			assert.Falsef(t, mi.MarOutcomeFor(drafts[0].ID).Done, "round %d: a refused write saved nothing", round)
			assert.Zerof(t, countAssetsNamed(t, h, drafts[0].Name), "round %d: a refused write leaves no peer", round)
			assert.Emptyf(t, mi.Arrivals, "round %d: no arrival", round)
			code, body = marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally")()
			require.Equalf(
				t,
				http.StatusOK,
				code,
				"round %d: the retry lands once every fate is settled: %v",
				round,
				body,
			)
		}
		mi = loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		assert.Truef(t, mi.MarOutcomeFor(drafts[0].ID).Done, "round %d: the author's Done flag stands", round)
		assert.Lenf(t, mi.Arrivals, 1, "round %d: the author's arrival stands", round)
		assert.Equalf(t, 1, countAssetsNamed(t, h, drafts[0].Name), "round %d: the peer exists once", round)
		assert.Zerof(t, countAssetsNamed(t, h, drafts[1].Name), "round %d: the second peer waits for its author", round)

		// A second telling of the first peer is refused, not a second peer.
		code, body = marginaliaCall(h, authorA, planID, drafts[0].ID, "a second telling")()
		assert.Equalf(t, http.StatusConflict, code, "round %d: a retry is refused: %v", round, body)
		assert.Equalf(t, 1, countAssetsNamed(t, h, drafts[0].Name), "round %d: still one peer", round)
	}
	t.Logf("write refused in %d of %d rounds, landed after the fate in the rest", refused, raceRounds)
}

// A broken_journey fate is created inside the same transaction as its outcome, so when it is
// the last fate and an author writes at once, the same holds: the fate lands once with its
// torn marginalia, and the write is refused whole or lands after.
func TestMakeIntroductions_Mar_BrokenJourneyLastWhileAnAuthorWrites_BothStand(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 2)
		authorA := (preparerIdx + 1) % len(h.tg.Players)
		code, body := h.post(
			preparerIdx,
			"/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-mar",
			map[string]any{
				"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[authorA].ID},
		)
		require.Equalf(t, http.StatusOK, code, "round %d: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally"),
			marOutcomeCall(h, preparerIdx, planID, map[string]any{
				"draft_id": drafts[1].ID, "outcome": "broken_journey",
				"text": "a courier with a ledger", "journey_text": "bandits took an ear"}),
		)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, preparer: %v", round, res[1].body)
		require.Containsf(t, []int{http.StatusOK, http.StatusConflict}, res[0].code,
			"round %d, author: %v", round, res[0].body)
		if res[0].code == http.StatusConflict {
			code, body = marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally")()
			require.Equalf(t, http.StatusOK, code, "round %d, retry: %v", round, body)
		}

		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		assert.Lenf(t, mi.Arrivals, 2, "round %d: both arrivals recorded", round)
		for _, d := range drafts {
			out := mi.MarOutcomeFor(d.ID)
			require.NotNilf(t, out, "round %d", round)
			assert.Truef(t, out.Done, "round %d: %s is Done", round, d.Name)
			assert.Equalf(t, 1, countAssetsNamed(t, h, d.Name), "round %d: %s exists once", round, d.Name)
		}
		h.requireResolved(planID, "mar")
	}
}
